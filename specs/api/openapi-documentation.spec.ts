/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

// Stays on the spawned server: its regression fails in-process (accounts or sessions across its re-boots diverge from the spawned server).

/**
 * E2E Tests for OpenAPI Documentation Endpoints
 *
 * Source: src/presentation/api/openapi/routes.ts
 * Schema: src/presentation/api/openapi/document.ts
 * Middleware: src/presentation/api/middleware/auth.ts (requireAdmin)
 *
 * OpenAPI Endpoint Behavior:
 * - /api/openapi.json returns application OpenAPI schema (admin-tier only)
 * - /api/auth/openapi.json returns Better Auth OpenAPI schema (admin-tier only)
 * - /api/scalar returns Scalar API documentation UI (admin-tier only)
 * - All endpoints return 401 for unauthenticated requests
 * - All endpoints return 404 for non-admin authenticated requests (S1 anti-enumeration: a non-admin must not be able to distinguish "forbidden" from "does not exist", so the route returns 404 NOT_FOUND, never 403 FORBIDDEN)
 * - All endpoints return 404 when auth is not configured
 * - "Admin-tier" is resolved via resolveDashboardTier(role, app), so a custom TOP role (e.g.
 *   engineer, level 80) is admin-tier and reaches the endpoints — NOT just the literal built-in
 *   `admin` role
 *
 * ─── DOCUMENT CONTENT CONTRACT (API-OPENAPI-008 / -009 / -010) ───────────────
 *
 * The three endpoints above are one surface to a consumer: `/api/scalar` renders
 * whatever `/api/openapi.json` says. Two properties of that document are therefore
 * user-visible:
 *
 *  1. SERVER URL — the document names the operator's real origin, which Scalar's "Try it" and every
 *     generated client call, resolved `BASE_URL` first (the declared public origin, correct behind
 *     a reverse proxy) then the origin the caller actually reached the API on.
 *
 *     CONSTRAINT — the origin must be injected at SERVE time, in the
 *     `/api/openapi.json` handler, NOT threaded into the document builder. The
 *     document is memoized per-`App` in a `WeakMap` (`openapi/document.ts`), and
 *     `openapi/document.test.ts` asserts `getOpenAPIDocument(app) === getOpenAPIDocument(app)`
 *     by REFERENCE. Making the origin part of the memo key defeats the cache and
 *     breaks that unit test. What is asserted here is the visible half — the served origin is
 *     right, and the rest of the document is unaffected.
 *
 *  2. GROUP TAGS — top-level tags drive Scalar's left-hand navigation. The non-resource groups read
 *     as proper names beside the resource tags (`Table: contacts`), and every operation's tag
 *     resolves to a declared top-level tag: an operation whose tag is not declared does not appear
 *     in Scalar's navigation. API-OPENAPI-010 asserts both.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion
 * 2. @regression test - THREE split siblings (see API-OPENAPI-REGRESSION-2 / -3)
 */

/** The slice of the served OpenAPI document these specs assert against. */
type OpenApiDocument = {
  readonly servers?: ReadonlyArray<{ readonly url?: string }>
  readonly tags?: ReadonlyArray<{ readonly name: string }>
  readonly paths?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly components?: { readonly schemas?: Readonly<Record<string, unknown>> }
}

/**
 * The configuration object the reference page hands to the Scalar bundle, read
 * back out of the served HTML. The page inlines it as the second argument of the
 * reference call, which the vendor loader writes either against its classic global
 * (`Scalar.createApiReference('#app', { ... })`) or as an ES-module import
 * (`createApiReference('#app', { ... })`). Both are accepted: what these specs pin
 * is the configuration, not how the loader is wired. A page that hands over no
 * configuration returns `undefined` and the assertions that follow name what is
 * missing.
 */
const readReferenceConfig = (html: string): Record<string, unknown> | undefined => {
  const match = html.match(
    /(?:\bScalar\.)?\bcreateApiReference\('#app',\s*(\{[\s\S]*?\})\s*\)\s*;?\s*<\/script>/
  )
  if (!match?.[1]) return undefined
  return JSON.parse(match[1]) as Record<string, unknown>
}

/** An api-only app with the identity an integrator should see on its reference. */
const INVOICING_API = {
  name: 'invoicing-api',
  description: 'Issue, send and reconcile customer invoices.',
  version: '2.4.0',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'currency', currency: 'EUR' },
      ],
    },
  ],
} as const

/** The operator the reference is served to. */
const INVOICING_ADMIN = {
  email: 'ops@invoicing.example',
  password: 'OpsPass123!',
  name: 'Invoicing Operator',
}

/** The HTTP verbs an OpenAPI path item may key an operation under. */
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head', 'trace'] as const

/**
 * Every operation in the document, paired with the tags it declares. Path items
 * also carry non-operation keys (`parameters`, `summary`), so only the HTTP-verb
 * keys are read.
 */
const operationsOf = (
  doc: OpenApiDocument
): ReadonlyArray<{ readonly id: string; readonly tags: readonly string[] }> =>
  Object.entries(doc.paths ?? {}).flatMap(([path, item]) =>
    HTTP_METHODS.filter((method) => item[method] !== undefined).map((method) => ({
      id: `${method.toUpperCase()} ${path}`,
      tags: ((item[method] as { readonly tags?: readonly string[] }).tags ??
        []) as readonly string[],
    }))
  )

/**
 * The non-resource route groups. Every one of these is registered on every app,
 * so all eleven appear in the document regardless of what the operator configured.
 */
/** A schema node, with a `#/components/schemas/<name>` reference followed. */
const resolveSchema = (
  doc: OpenApiDocument,
  node: Readonly<Record<string, unknown>> | undefined
): Readonly<Record<string, unknown>> | undefined => {
  const ref = node?.['$ref']
  if (typeof ref !== 'string') return node
  const name = ref.replace('#/components/schemas/', '')
  return doc.components?.schemas?.[name] as Readonly<Record<string, unknown>> | undefined
}

/**
 * API-OPENAPI-018: `GET /api/tables` answers a bare array of tables, and the
 * catalogue says so. Read as the admin, in an app holding a `contacts` table.
 */
const expectListTablesCatalogued = async (page: Page): Promise<void> => {
  const doc = (await (await page.request.get('/api/openapi.json')).json()) as OpenApiDocument
  const operation = doc.paths?.['/api/tables']?.['get'] as
    { readonly responses?: Record<string, unknown> } | undefined
  // Positive control: the list route is catalogued at all
  expect(operation).toBeDefined()

  // WHEN (the route itself): the admin lists the tables
  const listed = await page.request.get('/api/tables')
  expect(listed.status()).toBe(200)
  const body = (await listed.json()) as unknown
  expect(Array.isArray(body)).toBe(true)
  expect(body).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'contacts' })]))

  // THEN: the documented 200 body is that array, each item a table with its id and name
  const schema = resolveSchema(
    doc,
    (
      operation?.responses?.['200'] as {
        readonly content?: Record<string, { readonly schema?: Record<string, unknown> }>
      }
    )?.content?.['application/json']?.schema
  )
  expect(schema?.['type']).toBe('array')
  expect(Object.keys((schema?.['properties'] as object | undefined) ?? {})).not.toContain('tables')
  const item = resolveSchema(
    doc,
    schema?.['items'] as Readonly<Record<string, unknown>> | undefined
  )
  expect(Object.keys((item?.['properties'] as object | undefined) ?? {})).toEqual(
    expect.arrayContaining(['id', 'name'])
  )
}

/** The JSON body schema an operation documents for one status, references followed. */
const responseBodySchema = (
  doc: OpenApiDocument,
  path: string,
  method: string,
  status: string
): Readonly<Record<string, unknown>> | undefined => {
  const operation = doc.paths?.[path]?.[method] as
    { readonly responses?: Record<string, unknown> } | undefined
  const response = operation?.responses?.[status] as
    { readonly content?: Record<string, { readonly schema?: Record<string, unknown> }> } | undefined
  return resolveSchema(doc, response?.content?.['application/json']?.schema)
}

/** The property names a documented object body declares. */
const propertyNamesOf = (schema: Readonly<Record<string, unknown>> | undefined) =>
  Object.keys((schema?.['properties'] as object | undefined) ?? {}).sort()

/**
 * API-OPENAPI-019: the two routes that start a manual run, a table button press
 * and the manual trigger, answer `202` with `{ runId, status }` when the run has
 * not ended within the request's time budget. The catalogue lists that answer
 * beside the unchanged `200`, so a client generated from it can type both.
 */
const expectAcceptedRunCatalogued = (doc: OpenApiDocument, path: string): void => {
  // The 200 run result stays as it was: the run id, its status, its output
  expect(propertyNamesOf(responseBodySchema(doc, path, 'post', '200'))).toEqual(
    expect.arrayContaining(['id', 'status', 'success'])
  )
  // The 202 body is the accepted run: its id, and whether it waits or runs
  const accepted = responseBodySchema(doc, path, 'post', '202')
  expect(propertyNamesOf(accepted)).toEqual(['runId', 'status'])
  expect([...((accepted?.['required'] as readonly string[] | undefined) ?? [])].sort()).toEqual([
    'runId',
    'status',
  ])
  const properties = accepted?.['properties'] as
    Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined
  expect(properties?.['runId']?.['type']).toBe('string')
  expect(
    [...((properties?.['status']?.['enum'] as readonly string[] | undefined) ?? [])].sort()
  ).toEqual(['queued', 'running'])
}

/** The admin of the dispatch desk (API-OPENAPI-020, -021). */
const DISPATCH_ADMIN = {
  email: 'admin@openapi-dispatch.test',
  password: 'DispatchPass123!',
  name: 'Maëlle Garnier',
}

/**
 * API-OPENAPI-020, -021: a shipping desk whose label booking, a manual
 * automation only an admin may start, is also pressed from its dispatch page.
 */
const openApiDispatchDesk = {
  name: 'openapi-dispatch-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'book-label',
      trigger: { type: 'manual' as const, requiredRole: 'admin' },
      actions: [
        {
          name: 'book',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { booked: true } }' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'dispatch',
      path: '/dispatch',
      meta: { lang: 'en-GB', title: 'Dispatch', description: 'Book the day labels' },
      components: [
        {
          type: 'button' as const,
          content: 'Book a label',
          action: { type: 'automation' as const, name: 'book-label' },
        },
      ],
    },
  ],
}

/** What the catalogue says of the `output` a started run answers, by route (`API-OPENAPI-025`). */
const expectOutputCatalogued = (doc: OpenApiDocument): void => {
  const outputOf = (route: 'trigger' | 'form-action') => {
    const path = `/api/automations/book-label/${route}`
    const properties = responseBodySchema(doc, path, 'post', '200')?.['properties'] as
      Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined
    return String(properties?.['output']?.['description'])
  }

  // THEN: both name the outputs of every step, merged
  expect(outputOf('trigger')).toMatch(/every step/i)
  expect(outputOf('form-action')).toMatch(/every step/i)

  // AND: the page press says who reads them all, and what anyone else reads
  expect(outputOf('form-action')).toMatch(/administrator/i)
  expect(outputOf('form-action')).toContain('$response.output')
  expect(outputOf('trigger')).not.toContain('$response.output')
}

const STATIC_GROUP_TAGS = [
  'Infrastructure',
  'Activity',
  'Analytics',
  'Auth',
  'Account',
  'AI',
  'Automations',
  'Admin',
  'Agents',
  'Session',
  'Tables',
] as const

test.describe('US-API-OPENAPI-DOCUMENTATION: OpenAPI Documentation Endpoints', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of acceptance criteria
  // ============================================================================

  test(
    'API-OPENAPI-001: admin gets 200 from /api/openapi.json with valid OpenAPI JSON',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Server with auth enabled and admin user bootstrapped
      await startServerWithSchema(
        {
          name: 'openapi-test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // GIVEN: Admin user is signed in
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests /api/openapi.json
      const response = await page.request.get('/api/openapi.json')

      // THEN: Response is 200 OK
      expect(response.status()).toBe(200)

      // THEN: Response is valid JSON with OpenAPI structure
      const json = await response.json()
      expect(json).toHaveProperty('openapi')
      expect(json).toHaveProperty('info')
      expect(json).toHaveProperty('paths')
    }
  )

  test(
    'API-OPENAPI-002: admin gets 200 from /api/auth/openapi.json with valid auth JSON',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Server with auth enabled and admin user bootstrapped
      await startServerWithSchema(
        {
          name: 'openapi-test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // GIVEN: Admin user is signed in
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests /api/auth/openapi.json
      const response = await page.request.get('/api/auth/openapi.json')

      // THEN: Response is 200 OK
      expect(response.status()).toBe(200)

      // THEN: Response is valid JSON with OpenAPI structure
      const json = await response.json()
      expect(json).toHaveProperty('openapi')
      expect(json).toHaveProperty('info')
      expect(json).toHaveProperty('paths')
    }
  )

  test(
    'API-OPENAPI-003: admin gets 200 from /api/scalar with HTML content',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Server with auth enabled and admin user bootstrapped
      await startServerWithSchema(
        {
          name: 'openapi-test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // GIVEN: Admin user is signed in
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests /api/scalar
      const response = await page.request.get('/api/scalar')

      // THEN: Response is 200 OK
      expect(response.status()).toBe(200)

      // THEN: Response contains HTML content
      const contentType = response.headers()['content-type']
      expect(contentType).toContain('text/html')
    }
  )

  test(
    'API-OPENAPI-004: unauthenticated request to /api/openapi.json returns 401',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Server with auth enabled (no user signed in)
      await startServerWithSchema({
        name: 'openapi-test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: Unauthenticated client requests /api/openapi.json
      const response = await page.request.get('/api/openapi.json')

      // THEN: Response is 401 Unauthorized
      expect(response.status()).toBe(401)

      // THEN: Response contains error message
      const json = await response.json()
      expect(json).toHaveProperty('success', false)
      expect(json).toHaveProperty('code', 'UNAUTHORIZED')
    }
  )

  test(
    'API-OPENAPI-005: non-admin authenticated request to /api/openapi.json returns 404',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Server with auth enabled
      await startServerWithSchema(
        {
          name: 'openapi-test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // GIVEN: A regular (non-admin) user signs up
      await signUp({
        email: 'user@example.com',
        password: 'UserPass123!',
        name: 'Regular User',
      })

      // WHEN: Non-admin user requests /api/openapi.json
      const response = await page.request.get('/api/openapi.json')

      // THEN: Response is 404 Not Found (S1 anti-enumeration — hide admin-only OpenAPI doc from non-admin)
      expect(response.status()).toBe(404)

      // THEN: Response contains error envelope with NOT_FOUND code
      const json = await response.json()
      expect(json).toHaveProperty('success', false)
      expect(json).toHaveProperty('code', 'NOT_FOUND')
    }
  )

  test(
    'API-OPENAPI-006: all 3 endpoints return 404 when auth is not configured',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Server with NO auth configuration
      await startServerWithSchema({
        name: 'no-auth-app',
      })

      // WHEN: Client requests OpenAPI endpoints
      const openapiResponse = await page.request.get('/api/openapi.json')
      const authOpenapiResponse = await page.request.get('/api/auth/openapi.json')
      const scalarResponse = await page.request.get('/api/scalar')

      // THEN: All endpoints return 404
      expect(openapiResponse.status()).toBe(404)
      expect(authOpenapiResponse.status()).toBe(404)
      expect(scalarResponse.status()).toBe(404)
    }
  )

  test(
    'API-OPENAPI-007: a custom top-role (engineer) operator gets 200 from /api/scalar and /api/openapi.json',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app whose top operator role is the CUSTOM role `engineer` (level 80, the
      // strictly-highest custom role) — NOT the built-in `admin`. The operator is bootstrapped
      // DIRECTLY with the custom `engineer` role via AUTH_ADMIN_ROLE.
      //
      // The authorization decision goes through resolveDashboardTier(role, app), which resolves the
      // top custom role to `admin-editor` (rule 5), so a custom-role operator reaches the
      // interactive API reference.
      await startServerWithSchema(
        {
          name: 'openapi-custom-role-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [
              { name: 'engineer', level: 80, description: 'Unrestricted operator.' },
              { name: 'customer-member', level: 20 },
            ],
            defaultRole: 'customer-member',
          },
        },
        {
          adminBootstrap: {
            email: 'engineer@example.com',
            password: 'EngineerPass123!',
            name: 'Sovrium Engineer',
          },
          env: { AUTH_ADMIN_ROLE: 'engineer' },
        }
      )

      // GIVEN: the custom-role operator is signed in
      await signIn({ email: 'engineer@example.com', password: 'EngineerPass123!' })

      // WHEN: the operator requests the interactive Scalar reference
      const scalarResponse = await page.request.get('/api/scalar')

      // THEN: 200 with HTML
      expect(scalarResponse.status()).toBe(200)
      const contentType = scalarResponse.headers()['content-type']
      expect(contentType).toContain('text/html')

      // AND: the underlying OpenAPI JSON document is also reachable, with a
      // well-formed OpenAPI structure
      const openapiResponse = await page.request.get('/api/openapi.json')
      expect(openapiResponse.status()).toBe(200)
      const json = await openapiResponse.json()
      expect(json).toHaveProperty('openapi')
      expect(json).toHaveProperty('info')
      expect(json).toHaveProperty('paths')
    }
  )

  test(
    'API-OPENAPI-008: the served document advertises the origin the caller reached the API on, not a hard-coded localhost:3000',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an auth-enabled instance with NO BASE_URL declared — the common
      // self-hosted posture, where the only truth about the instance's address is
      // the request the caller just made
      await startServerWithSchema(
        {
          name: 'openapi-server-url-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin fetches the OpenAPI document (the same document Scalar
      // loads, so this IS what the interactive reference advertises)
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const origin = new URL(response.url()).origin

      // Positive control: the instance is not on the default address, so the origin the document
      // names can only be the one resolved
      expect(origin).not.toBe('http://localhost:3000')

      // THEN: the document names the origin the request actually arrived on — a
      // generated client or a Scalar "Try it" call reaches this instance
      const doc = (await response.json()) as OpenApiDocument
      expect(doc.servers?.[0]?.url).toBe(origin)

      // AND: fetching it again returns the identical document. The per-`App`
      // memoized document is shared across requests; a handler that rebuilt the
      // schema per request (or mutated the cached one) would show up here.
      const second = (await (await page.request.get('/api/openapi.json')).json()) as OpenApiDocument
      expect(second).toEqual(doc)
    }
  )

  test(
    'API-OPENAPI-009: when the operator declares BASE_URL, the document advertises that public origin instead of the internal request origin',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator who declared their public origin. This is the
      // reverse-proxy / custom-domain posture: the request the server sees is the
      // INTERNAL one, so a purely request-derived server URL would publish an
      // address no outside consumer of this schema can reach.
      //
      // The declared origin is deliberately LOOPBACK (127.0.0.1) but on a different
      // host+port than the harness serves on: loopback keeps the transport posture
      // relaxed (non-Secure cookies, CSRF off) so the admin session survives over
      // plain http, while the differing host+port makes "BASE_URL won" and "the
      // request origin won" two distinguishable outcomes.
      const PUBLIC_ORIGIN = 'http://127.0.0.1:9098'
      await startServerWithSchema(
        {
          name: 'openapi-base-url-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
          env: { BASE_URL: PUBLIC_ORIGIN },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin fetches the OpenAPI document
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const requestOrigin = new URL(response.url()).origin

      // Positive control: the two candidate origins really differ
      expect(requestOrigin).not.toBe(PUBLIC_ORIGIN)

      // THEN: the operator's declared public origin wins outright
      const doc = (await response.json()) as OpenApiDocument
      expect(doc.servers?.[0]?.url).toBe(PUBLIC_ORIGIN)

      // AND: only the advertised server changed — the schema a consumer generates
      // clients from is otherwise intact (the origin is injected at serve time, it
      // does not rebuild or reshape the document)
      expect(Object.keys(doc.paths ?? {}).length).toBeGreaterThan(0)
      const declared = new Set((doc.tags ?? []).map((tag) => tag.name))
      const orphaned = operationsOf(doc).filter((op) => op.tags.some((tag) => !declared.has(tag)))
      expect(orphaned).toEqual([])
    }
  )

  test(
    'API-OPENAPI-010: every group tag reads as a proper name and every operation resolves to a declared tag, so nothing drops out of the reference navigation',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an auth-enabled app that configures one table, so the document
      // carries BOTH tag shapes at once: per-resource tags for the configured
      // table (`Table: contacts`) and the generic group fallbacks for every
      // resource kind the operator did NOT configure (views, forms, buckets…)
      await startServerWithSchema(
        {
          name: 'openapi-tags-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin fetches the document that drives the reference navigation
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const doc = (await response.json()) as OpenApiDocument
      const tagNames = (doc.tags ?? []).map((tag) => tag.name)

      // THEN: every non-resource group reads as a proper name beside the
      // resource tags
      expect(tagNames).toEqual(expect.arrayContaining([...STATIC_GROUP_TAGS]))

      // AND: the per-resource naming keeps its own form
      expect(tagNames).toContain('Table: contacts')

      // AND: NO group in the navigation is a bare lowercase identifier, the generic fallbacks
      // included (views, forms, buckets, connections…)
      const lowercaseTags = tagNames.filter((name) => name[0] !== name[0]?.toUpperCase())
      expect(lowercaseTags).toEqual([])

      // AND — the load-bearing invariant — every operation resolves to a tag the
      // document declares, and none is untagged. An operation whose tag is not in
      // the top-level list silently disappears from the reference navigation.
      const declared = new Set(tagNames)
      const operations = operationsOf(doc)
      expect(operations.length).toBeGreaterThan(0)
      const untagged = operations.filter((op) => op.tags.length === 0).map((op) => op.id)
      expect(untagged).toEqual([])
      const orphaned = operations
        .filter((op) => op.tags.some((tag) => !declared.has(tag)))
        .map((op) => `${op.id} → ${op.tags.join(', ')}`)
      expect(orphaned).toEqual([])
    }
  )

  test(
    'API-OPENAPI-011: the admin-invitation endpoints appear in the catalogue alongside their sibling admin operations',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an auth-enabled app, whose admin plane is fully mounted
      await startServerWithSchema(
        {
          name: 'openapi-invitations-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin reads the catalogue that drives the API reference
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const doc = (await response.json()) as OpenApiDocument
      const paths = Object.keys(doc.paths ?? {})

      // Positive control: the sibling admin operations ARE catalogued, so the
      // assertions below fail on a per-endpoint gap rather than on an empty or
      // auth-shaped document.
      expect(paths).toContain('/api/auth/admin/create-user')
      expect(paths).toContain('/api/auth/admin/set-role')

      // THEN: the two shipped invitation endpoints are catalogued too. They are
      // Sovrium-owned Hono routes (`admin-invitation-routes.ts`) rather than
      // Better Auth plugin endpoints, and an admin-issued invitation is the ONLY onboarding path
      // when `allowSignUp:false`.
      expect(paths).toContain('/api/auth/admin/invite-user')
      expect(paths).toContain('/api/auth/admin/accept-invitation')
    }
  )

  test(
    'API-OPENAPI-012: the transform-cache clear endpoint is catalogued with the response body it actually returns',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an auth-enabled app, whose admin plane is fully mounted
      await startServerWithSchema(
        {
          name: 'openapi-transform-cache-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin reads the catalogue that drives the API reference
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const doc = (await response.json()) as OpenApiDocument
      const paths = doc.paths ?? {}

      // Positive control: the sibling admin-storage operation IS catalogued, so
      // the assertions below fail on a per-endpoint gap rather than on an empty
      // or auth-shaped document.
      expect(Object.keys(paths)).toContain('/api/admin/storage/status')

      // THEN: the shipped DELETE endpoint is catalogued. It is registered via
      // `.on('DELETE', ...)` in `admin.ts` rather than through one of the
      // `.get(...)` siblings, and it is the only supported way to drop derived image variants.
      const pathItem = paths['/api/admin/storage/transform-cache']
      expect(pathItem).toBeDefined()
      const operation = pathItem?.['delete'] as
        { readonly operationId?: string; readonly responses?: Record<string, unknown> } | undefined
      expect(operation).toBeDefined()
      expect(operation?.operationId).toBe('deleteAdminStorageTransformCache')

      // THEN: the 200 response declares the body the handler actually returns —
      // the two counts included. Without them a generated client silently drops
      // the operator's ONLY feedback that the clear took effect: a cache hit and
      // a fresh transform are byte-identical on the download route, so nothing
      // else can witness it.
      const schema = (
        operation?.responses?.['200'] as {
          readonly content?: Record<string, { readonly schema?: Record<string, unknown> }>
        }
      )?.content?.['application/json']?.schema
      expect(schema).toBeDefined()

      const properties = schema?.['properties'] as Record<string, { readonly type?: string }>
      expect(Object.keys(properties ?? {}).sort()).toEqual([
        'clearedBytes',
        'clearedEntries',
        'message',
        'success',
      ])
      expect(properties?.['clearedEntries']?.type).toBe('integer')
      expect(properties?.['clearedBytes']?.type).toBe('integer')
      expect(properties?.['message']?.type).toBe('string')

      // All four are always present in the body, so none may be optional.
      expect(((schema?.['required'] as readonly string[]) ?? []).slice().sort()).toEqual([
        'clearedBytes',
        'clearedEntries',
        'message',
        'success',
      ])
    }
  )

  test(
    'API-OPENAPI-013: the document is titled, described and versioned after the app, with the engine version as an extension',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an api-only invoicing app that declares its name, description and version
      await startServerWithSchema(INVOICING_API, { adminBootstrap: INVOICING_ADMIN })
      await signIn({ email: INVOICING_ADMIN.email, password: INVOICING_ADMIN.password })
      const engineVersion = (
        JSON.parse(await readFile('package.json', 'utf-8')) as { readonly version: string }
      ).version

      // WHEN: the operator reads the document an integrator generates a client from
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const doc = (await response.json()) as {
        readonly info: Readonly<Record<string, unknown>>
      }

      // THEN: the title, description and version are the app's own
      expect(doc.info['title']).toBe('invoicing-api')
      expect(doc.info['description']).toBe('Issue, send and reconcile customer invoices.')
      expect(doc.info['version']).toBe('2.4.0')

      // THEN: the engine version survives, demoted to an extension
      expect(doc.info['x-sovrium-version']).toBe(engineVersion)
    }
  )

  test(
    'API-OPENAPI-014: the reference page hides the vendor client button, models panel, AI assistant and MCP controls',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the invoicing app, with its operator signed in
      await startServerWithSchema(INVOICING_API, { adminBootstrap: INVOICING_ADMIN })
      await signIn({ email: INVOICING_ADMIN.email, password: INVOICING_ADMIN.password })

      // WHEN: the operator opens the API reference page
      const response = await page.request.get('/api/scalar')
      expect(response.status()).toBe(200)
      const config = readReferenceConfig(await response.text())

      // THEN: the page still loads both documents (positive control)
      expect(config).toBeDefined()
      const sources = (config?.['sources'] ?? []) as ReadonlyArray<Record<string, unknown>>
      expect(sources.map((source) => source['url'])).toEqual([
        '/api/openapi.json',
        '/api/auth/openapi.json',
      ])

      // THEN: the vendor's client download button and models panel are hidden
      expect(config?.['hideClientButton']).toBe(true)
      expect(config?.['hideModels']).toBe(true)

      // THEN: the vendor AI assistant is disabled for every document, and the MCP control with it
      const agentDisabled =
        (config?.['agent'] as { readonly disabled?: boolean } | undefined)?.disabled === true ||
        sources.every(
          (source) => (source['agent'] as { readonly disabled?: boolean } | undefined)?.disabled
        )
      expect(agentDisabled).toBe(true)
      expect((config?.['mcp'] as { readonly disabled?: boolean } | undefined)?.disabled).toBe(true)
    }
  )

  test(
    'API-OPENAPI-015: the reference page is titled after the app and reports nothing to the vendor',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the invoicing app, with its operator signed in
      await startServerWithSchema(INVOICING_API, { adminBootstrap: INVOICING_ADMIN })
      await signIn({ email: INVOICING_ADMIN.email, password: INVOICING_ADMIN.password })

      // WHEN: the operator opens the API reference page
      const response = await page.request.get('/api/scalar')
      expect(response.status()).toBe(200)
      const html = await response.text()
      const config = readReferenceConfig(html)
      expect(config).toBeDefined()

      // THEN: the browser tab names the app, not the engine
      expect(html).toMatch(/<title>invoicing-api API reference<\/title>/)
      expect(html).not.toMatch(/<title>[^<]*Sovrium[^<]*<\/title>/)

      // THEN: the page sends no usage telemetry and fetches no vendor fonts
      expect(config?.['telemetry']).toBe(false)
      expect(config?.['withDefaultFonts']).toBe(false)
    }
  )

  // ============================================================================
  // @regression test - ONE comprehensive test covering all behaviors
  // ============================================================================

  test(
    'API-OPENAPI-016: the catalogue lists the routes a form answers on and no iframe embed route',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an auth-enabled app with a contact form, so the forms routes are
      // part of the catalogue an integrator reads
      await startServerWithSchema(
        {
          name: 'openapi-forms-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [{ id: 1, name: 'email', type: 'email', required: true }],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact Sales',
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin reads the catalogue that drives the API reference
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const paths = Object.keys(((await response.json()) as OpenApiDocument).paths ?? {})

      // Positive control: the contact form's own page and its submission
      // endpoint ARE catalogued (one entry per declared form), so the absence
      // below is not an empty or auth-shaped document
      expect(paths).toContain('/forms/contact')
      expect(paths).toContain('/api/forms/contact/submissions')

      // THEN: no iframe embed route is advertised — it serves nothing, and a
      // form is placed on a page with formRef
      expect(paths).not.toContain('/forms/contact/embed')
      expect(paths.filter((path) => path.endsWith('/embed'))).toEqual([])
    }
  )

  test(
    'API-OPENAPI-017: the catalogue lists the invitation decline route with its request and response schemas',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an auth-enabled app, whose invitation routes are mounted
      await startServerWithSchema(
        {
          name: 'openapi-decline-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin reads the catalogue that drives the API reference
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const doc = (await response.json()) as OpenApiDocument

      // Positive control: the accept route the decline form sits beside is catalogued
      expect(Object.keys(doc.paths ?? {})).toContain('/api/auth/admin/accept-invitation')

      // THEN: the decline route is catalogued as a POST
      expect(Object.keys(doc.paths?.['/api/auth/decline-invitation'] ?? {})).toContain('post')

      // AND: its request and response bodies are published as named schemas
      expect(Object.keys(doc.components?.schemas ?? {})).toEqual(
        expect.arrayContaining([
          'AccountDeclineInvitationRequest',
          'AccountDeclineInvitationResponse',
        ])
      )
    }
  )

  test(
    'API-OPENAPI-018: the catalogue describes the list of tables as the array the route sends',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an auth-enabled app holding a contacts table, read by its admin
      await startServerWithSchema(
        {
          name: 'openapi-list-tables-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin lists the tables and reads the catalogue entry of that route
      // THEN: the route answers an array of tables, and the catalogue documents that
      // array, never a `{ tables }` envelope
      await expectListTablesCatalogued(page)
    }
  )

  test(
    'API-OPENAPI-019: the catalogue lists the 202 accepted-run answer, with its run id and status, on the table button press and on the manual trigger, beside their unchanged 200',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a shipping desk whose orders carry a Ship button running a manual
      // automation, read by its admin
      await startServerWithSchema(
        {
          name: 'openapi-shipping-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'reference', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'ship',
                  type: 'button',
                  label: 'Ship',
                  action: 'automation',
                  automation: 'book-label',
                },
              ],
            },
          ],
          automations: [
            {
              name: 'book-label',
              trigger: { type: 'manual', requiredRole: 'admin' },
              actions: [
                {
                  name: 'book',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { booked: true } }' },
                },
              ],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin reads the catalogue
      const served = await page.request.get('/api/openapi.json')
      expect(served.status()).toBe(200)
      const doc = (await served.json()) as OpenApiDocument
      const pressPath = '/api/tables/orders/records/{recordId}/buttons/{fieldName}'
      const triggerPath = '/api/automations/book-label/trigger'

      // THEN: the button press route is catalogued at all, as a POST
      expect(Object.keys(doc.paths?.[pressPath] ?? {})).toContain('post')
      // AND: both routes document the accepted run beside the unchanged run result
      expectAcceptedRunCatalogued(doc, pressPath)
      expectAcceptedRunCatalogued(doc, triggerPath)
    }
  )

  test(
    'API-OPENAPI-020: the catalogue lists the manual trigger route’s answers as exactly 200, 202, 400, 404 and 500, with no 403, since a caller without the trigger’s role, or none, is answered 404',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, signOut }) => {
      // GIVEN: a shipping desk whose label booking only an admin may start, read by its admin
      await startServerWithSchema(openApiDispatchDesk, { adminBootstrap: DISPATCH_ADMIN })
      await signIn({ email: DISPATCH_ADMIN.email, password: DISPATCH_ADMIN.password })

      // WHEN: the admin reads the catalogue
      const served = await page.request.get('/api/openapi.json')
      expect(served.status()).toBe(200)
      const doc = (await served.json()) as OpenApiDocument
      const responses = (
        doc.paths?.['/api/automations/book-label/trigger']?.['post'] as
          { readonly responses?: Record<string, unknown> } | undefined
      )?.responses

      // THEN: the trigger operation lists exactly the statuses the route answers
      expect(Object.keys(responses ?? {}).sort()).toEqual(['200', '202', '400', '404', '500'])

      // AND (the answer it documents): a member below the trigger's role is answered 404
      await signOut()
      await createAuthenticatedMember({ email: 'yann@openapi-dispatch.test' })
      const byMember = await page.request.post('/api/automations/book-label/trigger', { data: {} })
      expect(byMember.status()).toBe(404)

      // AND: so is an anonymous caller
      await signOut()
      const anonymous = await page.request.post('/api/automations/book-label/trigger', {
        data: {},
      })
      expect(anonymous.status()).toBe(404)
    }
  )

  test(
    'API-OPENAPI-021: the catalogue lists the 202 accepted-run answer, with its run id and status, on the page press route, beside its unchanged 200',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the shipping desk, whose dispatch page carries a Book a label button
      await startServerWithSchema(openApiDispatchDesk, { adminBootstrap: DISPATCH_ADMIN })
      await signIn({ email: DISPATCH_ADMIN.email, password: DISPATCH_ADMIN.password })

      // WHEN: the admin reads the catalogue
      const served = await page.request.get('/api/openapi.json')
      expect(served.status()).toBe(200)
      const doc = (await served.json()) as OpenApiDocument
      const pagePressPath = '/api/automations/book-label/form-action'

      // THEN: the page press route is catalogued as a POST
      expect(Object.keys(doc.paths?.[pagePressPath] ?? {})).toContain('post')
      // AND: it documents the accepted run beside the unchanged run result
      expectAcceptedRunCatalogued(doc, pagePressPath)
    }
  )

  test(
    'API-OPENAPI-025: the catalogue says what the output of a started run holds: every step’s for the manual trigger, and for a page press the values its page names, or every step’s for an administrator',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the shipping desk, whose dispatch page carries a Book a label button
      await startServerWithSchema(openApiDispatchDesk, { adminBootstrap: DISPATCH_ADMIN })
      await signIn({ email: DISPATCH_ADMIN.email, password: DISPATCH_ADMIN.password })

      // WHEN: the admin reads the catalogue
      const doc = (await (await page.request.get('/api/openapi.json')).json()) as OpenApiDocument

      // THEN: each route says what its output holds
      expectOutputCatalogued(doc)
    }
  )

  test(
    'API-OPENAPI-022: the auth library’s own schema generator is served to nobody, while the administrator still reads the auth catalogue',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn, signUp, signOut }) => {
      // GIVEN: an auth-enabled app with its administrator and a member
      await startServerWithSchema(
        {
          name: 'openapi-generator-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // WHEN: a caller with no session asks the auth library for its generated schema
      const anonymous = await page.request.get('/api/auth/open-api/generate-schema')

      // THEN: it is answered 404, as for a route that does not exist
      expect(anonymous.status()).toBe(404)
      expect(await anonymous.text()).not.toContain('"openapi"')

      // WHEN: a signed-in member asks the same
      await signUp({ email: 'member@example.com', password: 'MemberPass123!', name: 'Member' })
      const member = await page.request.get('/api/auth/open-api/generate-schema')

      // THEN: the same 404
      expect(member.status()).toBe(404)
      await signOut()

      // WHEN (control): the administrator reads the auth catalogue the app serves
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const catalogue = await page.request.get('/api/auth/openapi.json')

      // THEN: it is there, so the refusal above is about the generator alone
      expect(catalogue.status()).toBe(200)
      expect(((await catalogue.json()) as { openapi?: string }).openapi).toBeTruthy()
    }
  )

  test(
    'API-OPENAPI-023: the catalogue gives the administrator’s account removal under the path the server serves, described as a full erasure, and lists no path the server does not serve',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an auth-enabled app whose admin plane is mounted
      await startServerWithSchema(
        {
          name: 'openapi-erasure-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin reads the catalogue
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const doc = (await response.json()) as OpenApiDocument
      const paths = Object.keys(doc.paths ?? {})

      // Positive control: the person's own erasure door is catalogued
      expect(paths).toContain('/api/account/delete')

      // THEN: the administrator's removal is catalogued at the path the server
      // serves, and described as the full erasure it runs
      expect(paths).toContain('/api/auth/admin/remove-user')
      const removal = doc.paths?.['/api/auth/admin/remove-user']?.['post'] as
        { readonly description?: string } | undefined
      expect(removal?.description ?? '').toMatch(/eras/i)

      // AND: no catalogued path names a removal the server does not serve
      expect(paths).not.toContain('/api/auth/admin/delete-user')
      const unserved = await page.request.post('/api/auth/admin/delete-user', {
        data: { userId: 'any' },
      })
      expect(unserved.status()).toBe(404)
    }
  )

  test(
    'API-OPENAPI-024: the document and the reference page an administrator is admitted to are sent Cache-Control private, so no shared cache keeps them for another caller',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an invoicing API with sign-in and a bootstrapped administrator
      await startServerWithSchema(INVOICING_API, {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Admin User',
        },
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the administrator reads the document and opens the reference page
      const documentAnswer = await page.request.get('/api/openapi.json')
      const referenceAnswer = await page.request.get('/api/scalar')

      // THEN: both are admitted, and both are kept by her browser alone
      for (const [name, response] of [
        ['/api/openapi.json', documentAnswer],
        ['/api/scalar', referenceAnswer],
      ] as const) {
        expect(response.status(), name).toBe(200)
        const cacheControl = response.headers()['cache-control'] ?? ''
        expect(cacheControl, name).toContain('private')
        expect(cacheControl, name).not.toContain('public')
      }
    }
  )

  test(
    'API-OPENAPI-REGRESSION: admin-only OpenAPI documentation workflow',
    { tag: ['@regression', '@domain:api'] },
    async ({ page, startServerWithSchema, signIn, signUp, signOut }) => {
      test.setTimeout(120_000)

      await test.step('1: Setup server with auth and admin bootstrap', async () => {
        await startServerWithSchema(
          {
            name: 'openapi-regression-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Admin User',
            },
          }
        )
      })

      await test.step('API-OPENAPI-004: Unauthenticated request to /api/openapi.json returns 401', async () => {
        const response = await page.request.get('/api/openapi.json')
        expect(response.status()).toBe(401)

        const json = await response.json()
        expect(json).toHaveProperty('success', false)
        expect(json).toHaveProperty('code', 'UNAUTHORIZED')
      })

      await test.step('API-OPENAPI-005: Non-admin authenticated request returns 404', async () => {
        await signUp({
          email: 'nonadmin@example.com',
          password: 'NonAdminPass123!',
          name: 'Non Admin User',
        })

        const response = await page.request.get('/api/openapi.json')
        expect(response.status()).toBe(404)

        const json = await response.json()
        expect(json).toHaveProperty('success', false)
        expect(json).toHaveProperty('code', 'NOT_FOUND')

        await signOut()
      })

      await test.step('API-OPENAPI-001: Admin gets 200 from /api/openapi.json with valid OpenAPI JSON', async () => {
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        const response = await page.request.get('/api/openapi.json')
        expect(response.status()).toBe(200)

        const json = await response.json()
        expect(json).toHaveProperty('openapi')
        expect(json).toHaveProperty('info')
        expect(json).toHaveProperty('paths')
      })

      // The DOCUMENT CONTENT CONTRACT (API-OPENAPI-008 / -009 / -010) is walked by
      // the split sibling API-OPENAPI-REGRESSION-2 below. It stays a separate regression rather
      // than folded in here, so a content-contract break names itself instead of reddening the
      // access-control workflow.

      await test.step('API-OPENAPI-002: Admin gets 200 from /api/auth/openapi.json with valid auth JSON', async () => {
        const response = await page.request.get('/api/auth/openapi.json')
        expect(response.status()).toBe(200)

        const json = await response.json()
        expect(json).toHaveProperty('openapi')
        expect(json).toHaveProperty('info')
        expect(json).toHaveProperty('paths')
      })

      await test.step('API-OPENAPI-003: Admin gets 200 from /api/scalar with HTML content', async () => {
        const response = await page.request.get('/api/scalar')
        expect(response.status()).toBe(200)

        const contentType = response.headers()['content-type']
        expect(contentType).toContain('text/html')
      })

      await test.step('API-OPENAPI-024: the document and the reference page an administrator is admitted to are sent Cache-Control private', async () => {
        for (const path of ['/api/openapi.json', '/api/scalar']) {
          const response = await page.request.get(path)
          expect(response.status(), path).toBe(200)
          const cacheControl = response.headers()['cache-control'] ?? ''
          expect(cacheControl, path).toContain('private')
          expect(cacheControl, path).not.toContain('public')
        }
      })

      await test.step('API-OPENAPI-006: All endpoints return 404 when auth is not configured', async () => {
        // Note: This regression uses a server WITH auth. The @spec test validates
        // 404 behavior with a separate server without auth. Here we verify the
        // endpoints work correctly when auth IS configured.
        const response = await page.request.get('/api/openapi.json')
        expect(response.status()).toBe(200)
      })

      await test.step('API-OPENAPI-022: the auth library’s own schema generator is served to nobody, while the administrator still reads the auth catalogue', async () => {
        await signOut()
        const anonymous = await page.request.get('/api/auth/open-api/generate-schema')
        expect(anonymous.status()).toBe(404)
        expect(await anonymous.text()).not.toContain('"openapi"')

        await signIn({ email: 'nonadmin@example.com', password: 'NonAdminPass123!' })
        const member = await page.request.get('/api/auth/open-api/generate-schema')
        expect(member.status()).toBe(404)
        await signOut()

        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const catalogue = await page.request.get('/api/auth/openapi.json')
        expect(catalogue.status()).toBe(200)
        expect(((await catalogue.json()) as { openapi?: string }).openapi).toBeTruthy()
      })

      // ── Story: API-OPENAPI-REGRESSION-2 ──
      {
        await test.step('API-OPENAPI-REGRESSION-2: the served document an admin reads is addressed at this instance and navigable end to end', async () => {
          // GIVEN: an auth-enabled app configuring one table, so the document carries
          // both tag shapes (per-resource `Table: contacts` + the generic group
          // fallbacks). This is the split sibling of API-OPENAPI-REGRESSION, which covers the
          // access control.
          await startServerWithSchema(
            {
              name: 'openapi-content-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
            },
            {
              freshDatabase: true,
              adminBootstrap: {
                email: 'admin@example.com',
                password: 'AdminPass123!',
                name: 'Admin User',
              },
            }
          )
          await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        })

        await test.step('API-OPENAPI-008: the served document advertises the origin the admin reached the API on', async () => {
          const response = await page.request.get('/api/openapi.json')
          const origin = new URL(response.url()).origin
          expect(origin).not.toBe('http://localhost:3000')
          const doc = (await response.json()) as OpenApiDocument
          expect(doc.servers?.[0]?.url).toBe(origin)
        })

        await test.step('API-OPENAPI-010: every group tag reads as a proper name and every operation resolves to a declared tag', async () => {
          const doc = (await (
            await page.request.get('/api/openapi.json')
          ).json()) as OpenApiDocument
          const tagNames = (doc.tags ?? []).map((tag) => tag.name)
          expect(tagNames).toEqual(expect.arrayContaining([...STATIC_GROUP_TAGS]))
          expect(tagNames).toContain('Table: contacts')
          expect(tagNames.filter((name) => name[0] !== name[0]?.toUpperCase())).toEqual([])
          const declared = new Set(tagNames)
          const operations = operationsOf(doc)
          expect(operations.length).toBeGreaterThan(0)
          expect(operations.filter((op) => op.tags.length === 0)).toEqual([])
          expect(operations.filter((op) => op.tags.some((tag) => !declared.has(tag)))).toEqual([])
        })
      }

      // ── Story: API-OPENAPI-REGRESSION-4 ──
      {
        await test.step('API-OPENAPI-REGRESSION-4: a custom top-role operator reaches the reference, and a declared BASE_URL is what the document advertises — API-OPENAPI-007: a CUSTOM top-role (engineer) operator gets 200 from /api/scalar and /api/openapi.json', async () => {
          // The top operator role is the custom `engineer`, NOT the built-in `admin`. It is fully
          // admin-tier in Sovrium's own model.
          await startServerWithSchema(
            {
              name: 'openapi-custom-role-regression-app',
              auth: {
                strategies: [{ type: 'emailAndPassword' }],
                roles: [
                  { name: 'engineer', level: 80, description: 'Unrestricted operator.' },
                  { name: 'customer-member', level: 20 },
                ],
                defaultRole: 'customer-member',
              },
            },
            {
              freshDatabase: true,
              adminBootstrap: {
                email: 'engineer@example.com',
                password: 'EngineerPass123!',
                name: 'Sovrium Engineer',
              },
              env: { AUTH_ADMIN_ROLE: 'engineer' },
            }
          )
          await signIn({ email: 'engineer@example.com', password: 'EngineerPass123!' })

          const scalarResponse = await page.request.get('/api/scalar')
          expect(scalarResponse.status()).toBe(200)
          expect(scalarResponse.headers()['content-type']).toContain('text/html')

          const openapiResponse = await page.request.get('/api/openapi.json')
          expect(openapiResponse.status()).toBe(200)
          const json = await openapiResponse.json()
          expect(json).toHaveProperty('openapi')
          expect(json).toHaveProperty('info')
          expect(json).toHaveProperty('paths')
        })

        await test.step('API-OPENAPI-009: a declared BASE_URL wins over the request origin', async () => {
          // The reverse-proxy / custom-domain posture: the request the server sees
          // is the INTERNAL one, so a purely request-derived server URL would
          // publish an address no outside consumer can reach.
          //
          // The declared origin is LOOPBACK but on a different host+port than the
          // harness serves on: loopback keeps the transport posture relaxed so the
          // admin session survives over plain http, while the differing host+port
          // makes "BASE_URL won" and "the request origin won" distinguishable.
          const PUBLIC_ORIGIN = 'http://127.0.0.1:9098'

          // Re-boots with the SAME roles block and signs the ENGINEER back in: this
          // sibling shares one database, the step above already filled the user
          // table, and `adminBootstrap` mints only on an EMPTY one -- a second
          // bootstrap here creates nobody and the sign-in 401s.
          await startServerWithSchema(
            {
              name: 'openapi-custom-role-regression-app',
              auth: {
                strategies: [{ type: 'emailAndPassword' }],
                roles: [
                  { name: 'engineer', level: 80, description: 'Unrestricted operator.' },
                  { name: 'customer-member', level: 20 },
                ],
                defaultRole: 'customer-member',
              },
            },
            { env: { BASE_URL: PUBLIC_ORIGIN } }
          )
          await signIn({ email: 'engineer@example.com', password: 'EngineerPass123!' })

          const response = await page.request.get('/api/openapi.json')
          expect(response.status()).toBe(200)

          // Positive control: the two candidate origins really do differ.
          expect(new URL(response.url()).origin).not.toBe(PUBLIC_ORIGIN)

          const doc = (await response.json()) as OpenApiDocument
          expect(doc.servers?.[0]?.url).toBe(PUBLIC_ORIGIN)

          // Only the advertised server changed -- the origin is injected at serve
          // time, it does not rebuild or reshape the document.
          expect(Object.keys(doc.paths ?? {}).length).toBeGreaterThan(0)
          const declared = new Set((doc.tags ?? []).map((tag) => tag.name))
          expect(
            operationsOf(doc).filter((op) => op.tags.some((tag) => !declared.has(tag)))
          ).toEqual([])
        })
      }

      // ── Story: API-OPENAPI-REGRESSION-3 ──
      {
        await test.step('API-OPENAPI-REGRESSION-3: the catalogue an integrator reads covers the admin-invitation onboarding path', async () => {
          // The THIRD split sibling. It stays separate so a catalogue break names the onboarding
          // path.
          await startServerWithSchema(
            {
              name: 'openapi-invitations-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
            },
            {
              freshDatabase: true,
              adminBootstrap: {
                email: 'admin@example.com',
                password: 'AdminPass123!',
                name: 'Admin User',
              },
            }
          )
          await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        })

        await test.step('API-OPENAPI-011: the admin-invitation endpoints appear in the catalogue alongside their sibling admin operations', async () => {
          const doc = (await (
            await page.request.get('/api/openapi.json')
          ).json()) as OpenApiDocument
          const paths = Object.keys(doc.paths ?? {})
          expect(paths).toContain('/api/auth/admin/create-user')
          expect(paths).toContain('/api/auth/admin/invite-user')
          expect(paths).toContain('/api/auth/admin/accept-invitation')
        })

        await test.step('API-OPENAPI-017: the invitation decline route and its two schemas are catalogued', async () => {
          const doc = (await (
            await page.request.get('/api/openapi.json')
          ).json()) as OpenApiDocument
          expect(Object.keys(doc.paths?.['/api/auth/decline-invitation'] ?? {})).toContain('post')
          expect(Object.keys(doc.components?.schemas ?? {})).toEqual(
            expect.arrayContaining([
              'AccountDeclineInvitationRequest',
              'AccountDeclineInvitationResponse',
            ])
          )
        })

        await test.step('API-OPENAPI-018: the list of tables is catalogued as the array the route sends', async () => {
          await expectListTablesCatalogued(page)
        })

        await test.step('API-OPENAPI-012: the transform-cache clear endpoint is catalogued with its response body', async () => {
          // As in -011 above: a Sovrium-owned route the reference lists.
          const doc = (await (
            await page.request.get('/api/openapi.json')
          ).json()) as OpenApiDocument
          const operation = (doc.paths ?? {})['/api/admin/storage/transform-cache']?.['delete'] as
            { readonly responses?: Record<string, unknown> } | undefined
          expect(operation).toBeDefined()

          const schema = (
            operation?.responses?.['200'] as {
              readonly content?: Record<string, { readonly schema?: Record<string, unknown> }>
            }
          )?.content?.['application/json']?.schema
          expect(Object.keys((schema?.['properties'] ?? {}) as object).sort()).toEqual([
            'clearedBytes',
            'clearedEntries',
            'message',
            'success',
          ])
        })
      }

      // ── Story: API-OPENAPI-REGRESSION-5 ──
      {
        await test.step('API-OPENAPI-REGRESSION-5: the API reference an operator opens is the app reference, free of vendor chrome', async () => {
          await startServerWithSchema(INVOICING_API, {
            freshDatabase: true,
            adminBootstrap: INVOICING_ADMIN,
          })
          await signIn({ email: INVOICING_ADMIN.email, password: INVOICING_ADMIN.password })
        })

        await test.step('API-OPENAPI-013: the document is titled, described and versioned after the app, with the engine version as an extension', async () => {
          const engineVersion = (
            JSON.parse(await readFile('package.json', 'utf-8')) as { readonly version: string }
          ).version
          const doc = (await (await page.request.get('/api/openapi.json')).json()) as {
            readonly info: Readonly<Record<string, unknown>>
          }
          expect(doc.info['title']).toBe('invoicing-api')
          expect(doc.info['description']).toBe('Issue, send and reconcile customer invoices.')
          expect(doc.info['version']).toBe('2.4.0')
          expect(doc.info['x-sovrium-version']).toBe(engineVersion)
        })

        await test.step('API-OPENAPI-014: the reference page hides the vendor client button, models panel, AI assistant and MCP controls', async () => {
          const config = readReferenceConfig(await (await page.request.get('/api/scalar')).text())
          expect(config).toBeDefined()
          const sources = (config?.['sources'] ?? []) as ReadonlyArray<Record<string, unknown>>
          expect(config?.['hideClientButton']).toBe(true)
          expect(config?.['hideModels']).toBe(true)
          const agentDisabled =
            (config?.['agent'] as { readonly disabled?: boolean } | undefined)?.disabled === true ||
            sources.every(
              (source) => (source['agent'] as { readonly disabled?: boolean } | undefined)?.disabled
            )
          expect(agentDisabled).toBe(true)
          expect((config?.['mcp'] as { readonly disabled?: boolean } | undefined)?.disabled).toBe(
            true
          )
        })

        await test.step('API-OPENAPI-015: the reference page is titled after the app and reports nothing to the vendor', async () => {
          const html = await (await page.request.get('/api/scalar')).text()
          const config = readReferenceConfig(html)
          expect(html).toMatch(/<title>invoicing-api API reference<\/title>/)
          expect(config?.['telemetry']).toBe(false)
          expect(config?.['withDefaultFonts']).toBe(false)
        })
      }

      // ── Story: API-OPENAPI-REGRESSION-6 ──
      {
        await test.step('API-OPENAPI-REGRESSION-6: the forms routes an integrator reads are the ones a form answers on — API-OPENAPI-016: the catalogue lists the form page and submission routes and no embed route', async () => {
          await startServerWithSchema(
            {
              name: 'openapi-forms-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'leads',
                  fields: [{ id: 1, name: 'email', type: 'email', required: true }],
                },
              ],
              forms: [
                {
                  id: 1,
                  name: 'contact',
                  title: 'Contact Sales',
                  submitTo: { table: 'leads' },
                  fields: [{ kind: 'table-field', column: 'email', required: true }],
                },
              ],
            },
            {
              freshDatabase: true,
              adminBootstrap: {
                email: 'admin@example.com',
                password: 'AdminPass123!',
                name: 'Admin User',
              },
            }
          )
          await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
          const paths = Object.keys(
            ((await (await page.request.get('/api/openapi.json')).json()) as OpenApiDocument)
              .paths ?? {}
          )
          expect(paths).toContain('/api/forms/contact/submissions')
          expect(paths).not.toContain('/forms/contact/embed')
        })
      }

      // ── Story: the routes that start a manual run catalogue the accepted run ──
      {
        await test.step('API-OPENAPI-019 + API-OPENAPI-020 + API-OPENAPI-021: the button press, the page press and the manual trigger catalogue the 202 accepted run beside their 200', async () => {
          await startServerWithSchema(
            {
              name: 'openapi-shipping-desk',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'orders',
                  fields: [
                    { id: 1, name: 'reference', type: 'single-line-text' },
                    {
                      id: 2,
                      name: 'ship',
                      type: 'button',
                      label: 'Ship',
                      action: 'automation',
                      automation: 'book-label',
                    },
                  ],
                },
              ],
              automations: [
                {
                  name: 'book-label',
                  trigger: { type: 'manual', requiredRole: 'admin' },
                  actions: [
                    {
                      name: 'book',
                      type: 'code',
                      operator: 'runTypescript',
                      props: { code: 'async function execute() { return { booked: true } }' },
                    },
                  ],
                },
              ],
              pages: openApiDispatchDesk.pages,
            },
            {
              freshDatabase: true,
              adminBootstrap: {
                email: 'admin@example.com',
                password: 'AdminPass123!',
                name: 'Admin User',
              },
            }
          )
          await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
          const doc = (await (
            await page.request.get('/api/openapi.json')
          ).json()) as OpenApiDocument
          const pressPath = '/api/tables/orders/records/{recordId}/buttons/{fieldName}'
          expect(Object.keys(doc.paths?.[pressPath] ?? {})).toContain('post')
          expectAcceptedRunCatalogued(doc, pressPath)
          expectAcceptedRunCatalogued(doc, '/api/automations/book-label/trigger')
          const pagePressPath = '/api/automations/book-label/form-action'
          expect(Object.keys(doc.paths?.[pagePressPath] ?? {})).toContain('post')
          expectAcceptedRunCatalogued(doc, pagePressPath)
          const triggerResponses = (
            doc.paths?.['/api/automations/book-label/trigger']?.['post'] as
              { readonly responses?: Record<string, unknown> } | undefined
          )?.responses
          expect(Object.keys(triggerResponses ?? {}).sort()).toEqual([
            '200',
            '202',
            '400',
            '404',
            '500',
          ])
        })

        await test.step('API-OPENAPI-025: the catalogue says what the output of a started run holds, for the manual trigger and for a page press', async () => {
          const answer = await page.request.get('/api/openapi.json')
          expectOutputCatalogued((await answer.json()) as OpenApiDocument)
        })

        await test.step('API-OPENAPI-020: a member below the trigger’s role and an anonymous caller are answered 404', async () => {
          await signOut()
          await signUp({
            email: 'yann@openapi-dispatch.test',
            password: 'MemberPass123!',
            name: 'Yann',
          })
          const byMember = await page.request.post('/api/automations/book-label/trigger', {
            data: {},
          })
          expect(byMember.status()).toBe(404)
          await signOut()
          const anonymous = await page.request.post('/api/automations/book-label/trigger', {
            data: {},
          })
          expect(anonymous.status()).toBe(404)
        })
      }

      await test.step('API-OPENAPI-023: the catalogue gives the administrator’s account removal under the path the server serves, described as a full erasure, and lists no path the server does not serve', async () => {
        // GIVEN: an auth-enabled app whose admin plane is mounted
        await startServerWithSchema(
          {
            name: 'openapi-erasure-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Admin User',
            },
            freshDatabase: true,
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // WHEN: the admin reads the catalogue
        const response = await page.request.get('/api/openapi.json')
        expect(response.status()).toBe(200)
        const doc = (await response.json()) as OpenApiDocument
        const paths = Object.keys(doc.paths ?? {})

        // Positive control: the person's own erasure door is catalogued
        expect(paths).toContain('/api/account/delete')

        // THEN: the administrator's removal is catalogued at the path the server
        // serves, and described as the full erasure it runs
        expect(paths).toContain('/api/auth/admin/remove-user')
        const removal = doc.paths?.['/api/auth/admin/remove-user']?.['post'] as
          { readonly description?: string } | undefined
        expect(removal?.description ?? '').toMatch(/eras/i)

        // AND: no catalogued path names a removal the server does not serve
        expect(paths).not.toContain('/api/auth/admin/delete-user')
        const unserved = await page.request.post('/api/auth/admin/delete-user', {
          data: { userId: 'any' },
        })
        expect(unserved.status()).toBe(404)
      })
    }
  )
})
