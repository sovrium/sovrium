/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the boot ledger — `GET /api/admin/releases` and
 * `GET /api/admin/releases/:hash`.
 *
 * Source story: docs/user-stories/as-business-admin/admin/releases/ledger.md
 * Validates: US-ADMIN-RELEASES-LEDGER
 * Store: `boot-ledger.ts` under `src/infrastructure/database/drizzle/schema/`
 * Wire contract: `src/domain/models/api/admin/releases/ledger.ts`
 * Authorised by: ADR-022 amendment A6, surface 8. Rendered by: `/_admin/changelog` —
 * the console's own coverage is `specs/admin/console/dashboard/changelog.spec.ts`,
 * which boots the config and exercises what it DISPLAYS. This file owns the endpoint
 * contract, and it stays the sole authority for it: delete the console tomorrow and
 * every claim below still has to hold.
 *
 * What to know before editing:
 *
 *   the three tests that assert a 404 (`-010` … `-012`) would pass VACUOUSLY on
 *   a route that does not exist. A 404 from a guard and a 404 from an unmounted
 *   route are the same three digits. Each therefore carries an admin 200 in the
 *   SAME boot as its positive control, and that control is what makes the
 *   refusal mean something. Do not remove one because the route now exists —
 *   the day someone unmounts it, those controls are the only thing standing
 *   between an unmounted route and three passing security tests.
 *
 * `-006` is the one to write the implementation against, and it is the only test
 * here that can tell **capture-time** redaction from read-time. It asserts
 * against the stored database row, not the endpoint. An implementation that
 * redacts on serialisation passes every HTTP assertion in this file and still
 * leaves a plaintext credential in the operator's backups, in every restore, and
 * in the `MCP_EXPOSE_INTERNALS` reader — which A6 says is an unauthorised
 * surface rather than a defective one.
 *
 * `-002` is the one most likely to be lost. It says an unchanged restart writes
 * NOTHING. A server under a process supervisor restarts on a schedule, and a
 * ledger that records every one of those is a log rather than a ledger. It is
 * also the assertion that fails if the snapshot is serialised with unstable key
 * order, because then no two boots ever hash alike and every restart looks like
 * a change.
 *
 * `-008` is A6's sharpest bound made observable — *both sides of any diff are
 * boots that happened*. The baseline row has no other side, so its diff is
 * EMPTY. If a future change makes it fail by rendering the whole configuration
 * as `+` lines, the change has left the authorisation: that is a diff against an
 * empty configuration which never booted anywhere.
 *
 * ─── `-014` AND `-015` ARE NOT A VARIANT OF `-002`, AND WHAT KEEPS THEM GREEN ─
 *
 * `-002` says an unchanged RESTART writes nothing. `-014` says something one step
 * earlier: **one boot is one row.** The two come apart on a configuration the engine
 * has to RENDER on its way up.
 *
 * A page-scoped `search-input` opens the search-index gate, so `startServer`
 * runs its static render pass before the listener binds
 * (`prepareSearchArtifacts` → `prebuildSearchIndex` → `generateStatic`). A render that
 * ran the database startup chain, the ledger capture included, would write a boot row
 * of its own, and a DIFFERENT one: `replaceAppTokens` substitutes every `$t:` token in
 * `pages` for the language it is rendering, so its snapshot would hold `"Build amazing
 * apps"` where the real boot's holds `"$t:hero.subtitle"`. Two hashes that can never
 * converge, so every restart would write two rows whose diffs undo each other.
 *
 * `-015` is the half `-014` cannot state: WHICH of the two snapshots is the row.
 * Keeping the render pass's capture and dropping the real one would satisfy `-014` —
 * one boot, one row, one stable hash — and record a configuration the operator never
 * wrote. The row is the config as AUTHORED, because `$t:` resolution is per-language
 * and a ten-language app has ten renderings and one configuration. It is the story's
 * own bound: *nothing boot-varying may enter the snapshot.*
 *
 * What holds them is that the render pass creates no server at all.
 * `serverFactory.buildRenderApp` (`render-app.ts`) hands back a Hono app and the one
 * call that releases it, and it runs NEITHER process-wide chain — so there is no path
 * from a render to `runDatabaseStartup`, and therefore none to the capture. The chain
 * runs once per PROCESS instead, in `serverFactory.startDatabase`, which `startServer`
 * calls ahead of the render pass and `build` calls with `{ ephemeral: true }` so a
 * command that renders and exits records no boot.
 *
 * What is left to guard against is a render routed back through `create`, or a capture
 * moved out of `startDatabase` into something a render runs; neither shows up here as a
 * type error, and these two tests are what stand over them.
 *
 * ─── THE AT-REST PROBE IS POSTGRES-SHAPED, DELIBERATELY ─────────────────────
 *
 * `-006` reads `system.boot_ledger` through `executeQuery`, which is the default
 * fixture lane (PostgreSQL). The SQLite mirror is the flat-prefixed
 * `system_boot_ledger` and carries the same columns through `systemTable()`; its
 * parity is a schema-mirror concern rather than a second E2E run, and doubling
 * this file under `eachDialect` would buy one assertion at the cost of every
 * other test running twice.
 */

import { test, expect } from '@/specs/fixtures'
import type {
  AdminReleaseDetailResponse,
  AdminReleaseSummary,
  AdminReleasesListResponse,
} from '@/domain/models/api/admin/releases/ledger'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Ledger Admin' }
const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const

/**
 * The table every app below declares, so that a boot which changes only a page
 * can be told apart from one that changes the schema.
 */
const QUOTES = {
  name: 'quotes',
  fields: [
    { name: 'reference', type: 'single-line-text', required: true },
    { name: 'total', type: 'currency', currency: 'EUR' },
  ],
} as const

const MATERIALS = {
  name: 'materials',
  fields: [
    { name: 'label', type: 'single-line-text', required: true },
    { name: 'unit_price', type: 'currency', currency: 'EUR' },
  ],
} as const

/** Boot 1 — the baseline. One table, one page, a declared version. */
const v1App = {
  name: 'atelier-ledger',
  version: '1.0.0',
  auth: AUTH,
  tables: [QUOTES],
  pages: [{ name: 'Status', path: '/status', components: [] }],
} as const

/**
 * Boot 2 — a CONFIG-ONLY change. The version moves and a second page appears;
 * `tables` is byte-identical, so the engine derives no DDL and the binary is
 * unchanged, so it applies no migration. That combination is what `-004` and
 * `-005` each read one half of.
 */
const v1_1App = {
  name: 'atelier-ledger',
  version: '1.1.0',
  auth: AUTH,
  tables: [QUOTES],
  pages: [
    { name: 'Status', path: '/status', components: [] },
    { name: 'Quotes', path: '/quotes', components: [] },
  ],
} as const

/** Boot 3 — a SCHEMA change: a second table the engine has to create. */
const v1_2App = {
  name: 'atelier-ledger',
  version: '1.2.0',
  auth: AUTH,
  tables: [QUOTES, MATERIALS],
  pages: [{ name: 'Status', path: '/status', components: [] }],
} as const

/**
 * Sentinel credentials for `-006`, one per family, distinct so a leak names the
 * family that leaked it. The `LEDGERCANARY-` prefix is greppable in a JSON blob
 * and impossible to confuse with fixture data.
 *
 * The shape is borrowed from `specs/admin/config/schema.spec.ts` for the reason
 * that file records at length: a config routing every credential through `$env.`
 * leaves NOTHING to redact, so the assertions would pass against a completely
 * absent redactor. Only a hardcoded LITERAL reaches the `App` object, because
 * `$env.` references are resolved at use time and never at boot.
 */
const CANARY = {
  oauthClientSecret: 'LEDGERCANARY-OAUTH-clientsecret-a1',
  bearerToken: 'LEDGERCANARY-BEARER-token-b2',
  envResolvedValue: 'LEDGERCANARY-RESOLVED-osenv-c3',
} as const

/**
 * Values that MUST survive, and the reason `-006` is not vacuous.
 *
 * `publicClientId` is the positive control on the STORED ROW: it proves the
 * snapshot was found, is non-empty, and holds connection props — so the absence
 * of the secret beside it means something. Without it, an unwritten row and a
 * perfectly redacted one are the same empty string.
 */
const SURVIVES = {
  envToken: '$env.LEDGER_OAUTH_CLIENT_SECRET',
  publicClientId: 'public-ledger-client-id',
} as const

/** The OS environment the canary app boots with — the variable is `required`. */
const osEnv = { LEDGER_OAUTH_CLIENT_SECRET: CANARY.envResolvedValue } as const

const canaryApp = {
  name: 'ledger-canary',
  version: '2.0.0',
  auth: AUTH,
  env: [
    {
      key: 'LEDGER_OAUTH_CLIENT_SECRET',
      description: 'OAuth client secret for the ledger canary connection',
      required: true,
    },
  ],
  tables: [QUOTES],
  connections: [
    {
      name: 'google',
      type: 'oauth2',
      props: { clientId: SURVIVES.publicClientId, clientSecret: SURVIVES.envToken },
    },
    {
      name: 'custom-idp',
      type: 'oauth2',
      props: {
        clientId: 'another-public-id',
        clientSecret: CANARY.oauthClientSecret,
        authorizationUrl: 'https://idp.example.com/authorize',
        tokenUrl: 'https://idp.example.com/token',
      },
    },
    { name: 'shipping', type: 'bearer', props: { token: CANARY.bearerToken } },
  ],
} as const

/** A second boot of the canary app, so `-006` has a real diff to inspect. */
const canaryAppV2 = {
  ...canaryApp,
  version: '2.1.0',
  connections: [
    canaryApp.connections[0],
    canaryApp.connections[1],
    { name: 'shipping', type: 'bearer', props: { token: CANARY.bearerToken } },
    {
      name: 'warehouse',
      type: 'oauth2',
      props: {
        clientId: 'warehouse-public-id',
        clientSecret: CANARY.oauthClientSecret,
        authorizationUrl: 'https://warehouse.example.com/authorize',
        tokenUrl: 'https://warehouse.example.com/token',
      },
    },
  ],
} as const

/**
 * The localisation sentinels for `-014` and `-015`.
 *
 * `TOKEN` is what the operator WROTE and what the row must hold. `RENDERED` is
 * what `replaceAppTokens` substitutes for it when the engine renders English,
 * and it is deliberately a phrase no other fixture in this file uses, so that
 * finding it in a snapshot names the pass that put it there.
 *
 * They are keyed apart from the value on purpose: the translation TABLE is part
 * of the configuration and carries `RENDERED` as its value in every snapshot,
 * authored or rendered. Only the `$t:` PREFIX tells the two apart, which is why
 * `-015` asserts on the token's presence rather than on the phrase's absence.
 */
const LOCALISED = {
  key: 'ledger.intro',
  token: '$t:ledger.intro',
  rendered: 'Every quote this workshop has issued',
} as const

/**
 * Boot 4 — the workshop, localised, and searchable.
 *
 * Three declarations carry the whole scenario and each is load-bearing:
 *
 *   - `languages.translations` plus a `$t:` token in a page, so that rendering
 *     the config for a language produces a DIFFERENT document from the config.
 *     Without a token every rendering is byte-identical to the source and a render
 *     pass's own capture would be invisible.
 *   - a page-scoped `search-input`, which is what makes the engine render at
 *     all: it opens the search-index gate `hasPageSearchComponent` reads, and
 *     that gate is what sends a start through the render pass. An operator
 *     declaring site search is an ordinary thing to do, not a corner case.
 *   - `auth`, because the ledger is admin-gated and the test has to read it.
 *
 * Everything else is the `v1App` workshop, unchanged, so that a failure here
 * cannot be a failure of the fixture.
 */
const localisedApp = {
  name: 'atelier-localise',
  version: '1.0.0',
  auth: AUTH,
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
    translations: {
      en: { 'ledger.heading': 'Quotes', [LOCALISED.key]: LOCALISED.rendered },
    },
  },
  tables: [QUOTES],
  pages: [
    {
      name: 'Quotes',
      path: '/quotes',
      meta: { lang: 'en-US', title: 'Quotes' },
      components: [
        { type: 'search-input', scope: 'page', placeholder: 'Search quotes' },
        { type: 'text', element: 'h1', content: '$t:ledger.heading' },
        { type: 'text', element: 'p', content: LOCALISED.token },
      ],
    },
  ],
} as const

/**
 * The three response shapes come from the wire contract itself rather than being
 * re-declared here.
 *
 * That is deliberate and it is the `specs/admin/config/schema.spec.ts` pattern:
 * a hand-rolled local interface drifts from the schema silently, and the day it
 * does, these tests keep passing against a shape the endpoint no longer returns.
 * Importing the real types makes any divergence a typecheck error instead.
 */
type ReleaseSummary = AdminReleaseSummary
type ListResponse = AdminReleasesListResponse
type DetailResponse = AdminReleaseDetailResponse

test.describe('US-ADMIN-RELEASES-LEDGER: what this instance has booted, and what changed between two boots', () => {
  test(
    'ADMIN-RELEASES-LEDGER-001: a first boot writes exactly one baseline row, marked current, with no previous hash',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a database that has never carried this app, booted once
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the ledger
      const response = await request.get('/api/admin/releases')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as ListResponse

      // THEN: exactly one row, and it is the boot that just happened
      expect(body.total).toBe(1)
      expect(body.releases).toHaveLength(1)

      const baseline = body.releases[0] as ReleaseSummary
      expect(baseline.current).toBe(true)
      expect(baseline.version).toBe('1.0.0')
      expect(body.currentVersion).toBe('1.0.0')

      // THEN: it has no predecessor. Both nulls together are the claim — a
      // baseline row carrying a previous hash would mean the ledger invented a
      // side of a diff that never booted.
      expect(baseline.previousConfigHash).toBeNull()
      expect(baseline.previousEngineVersion).toBeNull()

      // THEN: the hash is the twelve hex characters computeConfigHash produces,
      // and the list echoes it as the current one.
      expect(baseline.configHash).toMatch(/^[0-9a-f]{12}$/)
      expect(body.currentHash).toBe(baseline.configHash)

      // THEN: the engine version is a real version, not a placeholder.
      expect(baseline.engineVersion).toMatch(/^\d+\.\d+\.\d+/)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-002: an unchanged restart writes nothing and leaves the original row untouched',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: one boot, and the row it wrote
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const first = (await (await request.get('/api/admin/releases')).json()) as ListResponse
      const firstRow = first.releases[0] as ReleaseSummary

      // WHEN: the SAME configuration boots again over the same database, which
      // is what a process supervisor does on a schedule
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THEN: the ledger is unchanged. Not "a second identical row" and not "the
      // row re-stamped with a new time" — nothing was written, because nothing
      // about what the instance runs changed.
      const second = (await (await request.get('/api/admin/releases')).json()) as ListResponse
      expect(second.total).toBe(1)

      const secondRow = second.releases[0] as ReleaseSummary
      expect(secondRow.id).toBe(firstRow.id)
      expect(secondRow.configHash).toBe(firstRow.configHash)
      expect(secondRow.bootedAt).toBe(firstRow.bootedAt)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-003: a config-only change writes a second row whose previous hash is the first row own hash',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a baseline boot
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })

      // WHEN: a second boot changes the version and adds a page, touching no table
      await startServerWithSchema(v1_1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const body = (await (await request.get('/api/admin/releases')).json()) as ListResponse

      // THEN: two rows, newest first
      expect(body.total).toBe(2)
      const [newest, oldest] = body.releases as readonly [ReleaseSummary, ReleaseSummary]
      expect(newest.version).toBe('1.1.0')
      expect(oldest.version).toBe('1.0.0')

      // THEN: the chain is intact — the newest row points at the one before it,
      // which is the only thing that makes a row-to-row diff possible at all.
      expect(newest.previousConfigHash).toBe(oldest.configHash)
      expect(newest.configHash).not.toBe(oldest.configHash)

      // THEN: exactly one row is current, and it is the newest
      expect(newest.current).toBe(true)
      expect(oldest.current).toBe(false)
      expect(body.releases.filter((release) => release.current)).toHaveLength(1)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-004: the baseline row names the engine migrations it starts from, and a same-binary change names none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a baseline boot followed by a config-only change on the SAME binary
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await startServerWithSchema(v1_1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const list = (await (await request.get('/api/admin/releases')).json()) as ListResponse
      const [newest, baseline] = list.releases as readonly [ReleaseSummary, ReleaseSummary]

      // WHEN: each row is read in full
      const baselineDetail = (await (
        await request.get(`/api/admin/releases/${baseline.id}`)
      ).json()) as DetailResponse
      const newestDetail = (await (
        await request.get(`/api/admin/releases/${newest.id}`)
      ).json()) as DetailResponse

      // THEN: the baseline row, which has no predecessor, names every engine
      // migration the database currently records — the honest statement that
      // this is the engine state the ledger starts from.
      expect(baselineDetail.engineMigrations.length).toBeGreaterThan(0)
      expect(baseline.engineMigrationCount).toBe(baselineDetail.engineMigrations.length)

      // THEN: each entry is a real folder with a time and a statement count. The
      // count is asserted as positive rather than exact on purpose: an exact
      // number would pin the shipped migration set and rot on the next
      // db:generate, and a spec that has to be edited on every engine change is
      // one people learn to edit without reading.
      for (const migration of baselineDetail.engineMigrations) {
        expect(migration.folder).toMatch(/^\d{14}_/)
        expect(migration.statements).toBeGreaterThan(0)
        expect(migration.appliedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      }

      // THEN: the second boot ran the same binary, so it applied nothing.
      expect(newestDetail.engineMigrations).toEqual([])
      expect(newest.engineMigrationCount).toBe(0)
      expect(newest.previousEngineVersion).toBe(newest.engineVersion)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-005: a boot that adds a table records the derived DDL, and a boot that touches no table records none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: three boots — baseline, a table added, then a page-only change
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await startServerWithSchema(v1_2App, { adminBootstrap: ADMIN })
      await startServerWithSchema(v1_1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const list = (await (await request.get('/api/admin/releases')).json()) as ListResponse
      expect(list.total).toBe(3)
      const [pageOnly, tableAdded] = list.releases as readonly [
        ReleaseSummary,
        ReleaseSummary,
        ReleaseSummary,
      ]

      // WHEN: the boot that added `materials` is read
      const withTable = (await (
        await request.get(`/api/admin/releases/${tableAdded.id}`)
      ).json()) as DetailResponse

      // THEN: the derived DDL names the table and creates it
      const materialsDdl = withTable.schemaChanges.filter((change) => change.table === 'materials')
      expect(materialsDdl.length).toBeGreaterThan(0)
      expect(materialsDdl.some((change) => /create\s+table/i.test(change.statement))).toBe(true)
      expect(tableAdded.schemaChangeCount).toBe(withTable.schemaChanges.length)

      // WHEN: the boot that changed only a page is read
      const withoutTable = (await (
        await request.get(`/api/admin/releases/${pageOnly.id}`)
      ).json()) as DetailResponse

      // THEN: no DDL at all. A page is not a table, and a ledger that recorded
      // DDL for one would be reporting work the engine never did.
      expect(withoutTable.schemaChanges).toEqual([])
      expect(pageOnly.schemaChangeCount).toBe(0)
      expect(pageOnly.tables).toBe(0)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-006: a hardcoded connection secret is absent from the stored snapshot, the diff and the DDL, while its public sibling survives',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      // GIVEN: two boots of an app that hardcodes a literal credential beside an
      // $env-referencing one, so there is genuinely something to redact
      await startServerWithSchema(canaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await startServerWithSchema(canaryAppV2, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the stored rows are read straight out of the database, bypassing
      // every HTTP serializer. This is the assertion the whole surface stands
      // on: an implementation that redacts on the way OUT passes every other
      // test in this file and still leaves a plaintext credential at rest, in
      // every backup and in the MCP internal-table reader.
      const stored = await executeQuery(
        `SELECT string_agg(snapshot::text || ' ' || derived_ddl::text || ' ' || summary, ' ') AS blob
         FROM system.boot_ledger`
      )
      const atRest = String(stored['blob'] ?? '')

      // THEN: the positive control first. Without it an unwritten row and a
      // perfectly redacted one are the same empty string, and every absence
      // below would pass vacuously.
      expect(atRest).toContain(SURVIVES.publicClientId)

      // THEN: no literal credential is at rest, in any column of any row
      expect(atRest).not.toContain(CANARY.oauthClientSecret)
      expect(atRest).not.toContain(CANARY.bearerToken)

      // THEN: nor is the RESOLVED value of the $env reference. This is not
      // redundant with the two above — it proves the premise the design rests
      // on, that $env references are resolved at use time and the App object
      // holds the token rather than the value. An implementation that resolved
      // them at boot would leak this while passing everything else.
      expect(atRest).not.toContain(CANARY.envResolvedValue)

      // THEN: the $env token itself survives. A variable name is not a
      // credential, and seeing which variable feeds a field is the whole point.
      expect(atRest).toContain(SURVIVES.envToken)

      // WHEN: the same boot is read over HTTP, diff included
      const list = (await (await request.get('/api/admin/releases')).json()) as ListResponse
      const newest = list.releases[0] as ReleaseSummary
      const detail = await request.get(`/api/admin/releases/${newest.configHash}`)
      expect(detail.status()).toBe(200)
      const served = await detail.text()

      // THEN: nothing leaks through the diff either, and the diff is not empty —
      // a second boot that added a connection has something to say.
      const parsed = JSON.parse(served) as DetailResponse
      expect(parsed.diff.length).toBeGreaterThan(0)
      expect(served).not.toContain(CANARY.oauthClientSecret)
      expect(served).not.toContain(CANARY.bearerToken)
      expect(served).not.toContain(CANARY.envResolvedValue)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-007: the list is newest-first and its flat totals agree with its own rows',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: three boots, each a real change
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await startServerWithSchema(v1_1App, { adminBootstrap: ADMIN })
      await startServerWithSchema(v1_2App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the ledger
      const body = (await (await request.get('/api/admin/releases')).json()) as ListResponse

      // THEN: newest first, by boot time
      const times = body.releases.map((release) => Date.parse(release.bootedAt))
      expect(times).toEqual([...times].sort((a, b) => b - a))
      expect(body.releases.map((release) => release.version)).toEqual(['1.2.0', '1.1.0', '1.0.0'])

      // THEN: the totals are derived from the rows rather than carried beside
      // them, so the two cannot disagree. A ledger of three whose total reads
      // four is the kind of defect that survives a 200.
      expect(body.total).toBe(body.releases.length)
      expect(body.engineMigrations).toBe(
        body.releases.reduce((sum, release) => sum + release.engineMigrationCount, 0)
      )
      expect(body.schemaChanges).toBe(
        body.releases.reduce((sum, release) => sum + release.schemaChangeCount, 0)
      )

      // THEN: `since` is the oldest retained row, which is where this ledger
      // can still answer from
      expect(body.since).toBe((body.releases[body.releases.length - 1] as ReleaseSummary).bootedAt)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-008: a detail read by config hash returns that boot, and the baseline row diff is empty',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a baseline boot and a config-only change
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await startServerWithSchema(v1_1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const list = (await (await request.get('/api/admin/releases')).json()) as ListResponse
      const [newest, baseline] = list.releases as readonly [ReleaseSummary, ReleaseSummary]

      // WHEN: the newest boot is read by its config hash
      const response = await request.get(`/api/admin/releases/${newest.configHash}`)
      expect(response.status()).toBe(200)
      const detail = (await response.json()) as DetailResponse

      // THEN: it is that boot, and its diff has the other side of the pair
      expect(detail.configHash).toBe(newest.configHash)
      expect(detail.previousConfigHash).toBe(baseline.configHash)
      expect(detail.previousBootedAt).toBe(baseline.bootedAt)

      // THEN: the diff is unified lines and nothing else. Both sides of it
      // booted on this instance, which is the bound A6 draws.
      expect(detail.diff.length).toBeGreaterThan(0)
      expect(detail.diff.some((line) => line.startsWith('@@'))).toBe(true)
      expect(detail.diff.some((line) => line.startsWith('+'))).toBe(true)
      for (const line of detail.diff) {
        expect(line).toMatch(/^[-+@ ]/)
      }
      expect(detail.added).toBeGreaterThan(0)

      // WHEN: the BASELINE row is read
      const baselineDetail = (await (
        await request.get(`/api/admin/releases/${baseline.configHash}`)
      ).json()) as DetailResponse

      // THEN: no diff and no previous hash. Not the whole configuration rendered
      // as `+` lines — that would be a diff against an empty configuration that
      // never booted anywhere, which is precisely what A6 refuses. If this
      // assertion is ever "fixed" into passing with additions, the fix is wrong.
      expect(baselineDetail.diff).toEqual([])
      expect(baselineDetail.previousConfigHash).toBeNull()
      expect(baselineDetail.previousBootedAt).toBeNull()
      expect(baselineDetail.added).toBe(0)
      expect(baselineDetail.removed).toBe(0)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-009: a boot is addressable by its row id, and a repeated hash resolves to the newest row carrying it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: A then B then A again — an operator who reverted a change and
      // redeployed. Three boots, three rows, and TWO of them carry the same
      // config hash, which is exactly why a hash is not an identity.
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await startServerWithSchema(v1_1App, { adminBootstrap: ADMIN })
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const list = (await (await request.get('/api/admin/releases')).json()) as ListResponse
      expect(list.total).toBe(3)

      const [reverted, middle, original] = list.releases as readonly [
        ReleaseSummary,
        ReleaseSummary,
        ReleaseSummary,
      ]

      // THEN: the revert genuinely reproduced the original configuration, so the
      // two rows share a hash. A unique index on config_hash would have refused
      // this boot, which is why there is not one.
      expect(reverted.configHash).toBe(original.configHash)
      expect(reverted.id).not.toBe(original.id)
      expect(middle.configHash).not.toBe(original.configHash)

      // WHEN: that shared hash is used as an address
      const byHash = (await (
        await request.get(`/api/admin/releases/${reverted.configHash}`)
      ).json()) as DetailResponse

      // THEN: it resolves to the NEWEST row carrying it — the one an operator
      // almost always means, and the one whose diff is non-empty
      expect(byHash.id).toBe(reverted.id)
      expect(byHash.previousConfigHash).toBe(middle.configHash)

      // WHEN: the older twin is addressed by its row id instead
      const byId = (await (
        await request.get(`/api/admin/releases/${original.id}`)
      ).json()) as DetailResponse

      // THEN: the row id reaches it exactly, which is what keeps every boot
      // reachable once a hash stops being unique
      expect(byId.id).toBe(original.id)
      expect(byId.previousConfigHash).toBeNull()
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-010: an unknown hash answers 404, never 400 and never 500',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin on an instance with a ledger
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // GIVEN: the positive control — the route is mounted and serves this admin
      expect((await request.get('/api/admin/releases')).status()).toBe(200)

      // WHEN: a well-formed hash that belongs to no row here is requested
      const wellFormed = await request.get('/api/admin/releases/0123456789ab')

      // THEN: 404. A 400 would tell an anonymous prober the shape was right, and
      // to a caller this is indistinguishable from a hash belonging to another
      // instance.
      expect(wellFormed.status()).toBe(404)

      // WHEN: something that is neither a hash nor an id is requested
      const malformed = await request.get('/api/admin/releases/not-a-hash-at-all')

      // THEN: 404 again — the same answer, for the same reason, and never a 500
      // from a parser that assumed its input
      expect(malformed.status()).toBe(404)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-011: an anonymous caller gets 404 on both reads, in a boot where an admin gets 200',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: one boot, read by the admin first. This 200 is the POSITIVE
      // CONTROL and it is not optional: a 404 from a guard and a 404 from a
      // route nobody mounted are the same three digits.
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const list = await request.get('/api/admin/releases')
      expect(list.status()).toBe(200)
      const row = ((await list.json()) as ListResponse).releases[0] as ReleaseSummary
      expect((await request.get(`/api/admin/releases/${row.configHash}`)).status()).toBe(200)

      // WHEN: nobody is signed in
      await request.post('/api/auth/sign-out')

      // THEN: 404 on the SEGMENT-LESS list path specifically. Hono needs at
      // least one segment to match `/*`, so a requireAdminTier mounted only on
      // `/api/admin/releases/*` leaves exactly this URL open to anonymous
      // callers — asserting here rather than on a child path is the point.
      expect((await request.get('/api/admin/releases')).status()).toBe(404)

      // THEN: and 404 on the detail read, which the wildcard does cover
      expect((await request.get(`/api/admin/releases/${row.configHash}`)).status()).toBe(404)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-012: a member gets 404 on both reads, never 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request }) => {
      // GIVEN: one boot, with the admin 200 beside it as the control
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const list = await request.get('/api/admin/releases')
      expect(list.status()).toBe(200)
      const row = ((await list.json()) as ListResponse).releases[0] as ReleaseSummary

      // WHEN: a signed-in user holding the default non-admin role asks
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Ledger Member',
      })

      // THEN: 404 on both. Standing rule S1 — a 403 tells a member the endpoint
      // exists, and the boot history of an instance is a map of its deploys.
      expect((await request.get('/api/admin/releases')).status()).toBe(404)
      expect((await request.get(`/api/admin/releases/${row.configHash}`)).status()).toBe(404)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-013: both reads set Cache-Control no-store',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin on an instance with a ledger
      await startServerWithSchema(v1App, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: both reads are made
      const list = await request.get('/api/admin/releases')
      const row = ((await list.json()) as ListResponse).releases[0] as ReleaseSummary
      const detail = await request.get(`/api/admin/releases/${row.configHash}`)

      // THEN: neither is cacheable. The ledger grows on every changed boot, so a
      // cached list answers "what has this instance run?" with what it had run
      // some time ago — the same reason the two config-introspection reads next
      // door are no-store.
      expect(list.headers()['cache-control']).toBe('no-store')
      expect(detail.headers()['cache-control']).toBe('no-store')
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-014: a localised app that renders on the way up still writes one row per boot, and an identical restart writes none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: one boot of a config that declares both translations and a
      // page-scoped search, so the engine renders the pages for its search
      // index before the listener binds
      await startServerWithSchema(localisedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the ledger after that single boot
      const first = (await (await request.get('/api/admin/releases')).json()) as ListResponse

      // THEN: ONE row. The internal render pass binds nothing — `buildRenderApp`
      // returns a Hono app and runs neither startup chain — so the only capture is the
      // one the start itself runs. A boot is one row: an index build is not a deploy,
      // and an operator reading the timeline must see what they shipped, not what the
      // engine did to itself on the way up.
      expect(first.total).toBe(1)
      const firstRow = first.releases[0] as ReleaseSummary
      expect(firstRow.configHash).toMatch(/^[0-9a-f]{12}$/)
      expect(first.currentHash).toBe(firstRow.configHash)

      // WHEN: the byte-identical configuration boots again
      await startServerWithSchema(localisedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const second = (await (await request.get('/api/admin/releases')).json()) as ListResponse

      // THEN: the ledger is unchanged, exactly as -002 requires of a plainer
      // app. The restart is asserted as well as the first boot because the two
      // fail differently: a duplicate row would leave the hash stable, while
      // two snapshots that can never converge leave the ledger alternating
      // between them for as long as the instance is restarted.
      expect(second.total).toBe(1)
      expect(second.releases[0]?.id).toBe(firstRow.id)
      expect(second.releases[0]?.bootedAt).toBe(firstRow.bootedAt)

      // THEN: and one hash across every row the ledger holds. Said as a SET
      // because that is the shape to rule out — not "a row too many" but two hashes
      // taking turns, each row's diff undoing the one before it.
      expect(new Set(second.releases.map((release) => release.configHash)).size).toBe(1)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-015: every recorded boot holds the configuration as authored, tokens unresolved',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: one boot of the localised app
      await startServerWithSchema(localisedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: every stored snapshot is asked whether it still carries the token
      // the operator wrote. Read at rest rather than over the wire for -006's
      // reason and one more: a correct ledger holds a single baseline row whose
      // diff is empty by -008, so there is no wire field left in which a wrong
      // snapshot could be seen at all.
      const counted = await executeQuery(
        `SELECT count(*) AS total_rows,
                count(*) FILTER (WHERE snapshot::text LIKE '%${LOCALISED.token}%') AS authored_rows
         FROM system.boot_ledger`
      )
      const totalRows = Number(counted['total_rows'] ?? 0)
      const authoredRows = Number(counted['authored_rows'] ?? 0)

      // THEN: the positive control. Without it an empty table passes every
      // count comparison below, and "no row holds a rendering" would be true of
      // a ledger that holds nothing at all.
      expect(totalRows).toBeGreaterThan(0)

      // THEN: no recorded boot is a RENDERING of the configuration. The engine
      // resolves `$t:` per language, so a rendering is one of as many documents
      // as the app has languages, and recording one of them would have the
      // ledger claim the instance booted a configuration nobody wrote — and
      // report a change on the next boot that reverted it.
      expect(totalRows - authoredRows).toBe(0)
    }
  )

  test(
    'ADMIN-RELEASES-LEDGER-REGRESSION: an operator traces three deploys end to end without a credential crossing the boundary',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request, executeQuery }) => {
      test.setTimeout(60_000)

      // GIVEN: an app that hardcodes a literal credential beside an
      // $env-referencing one, booted three times: baseline, a connection added,
      // then back to the original configuration.
      await startServerWithSchema(canaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await startServerWithSchema(canaryAppV2, { adminBootstrap: ADMIN, env: osEnv })
      // Re-boot: the ledger records each boot of a changed configuration
      await startServerWithSchema(canaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      let list: ListResponse = {
        releases: [],
        total: 0,
        since: null,
        engineMigrations: 0,
        schemaChanges: 0,
        currentVersion: null,
        currentHash: null,
        generatedAt: '',
      }

      await test.step('ADMIN-RELEASES-LEDGER-001 + ADMIN-RELEASES-LEDGER-003 + ADMIN-RELEASES-LEDGER-007: three boots, newest first, one current, totals that agree', async () => {
        const response = await request.get('/api/admin/releases')
        expect(response.status()).toBe(200)
        list = (await response.json()) as ListResponse

        expect(list.total).toBe(3)
        expect(list.total).toBe(list.releases.length)
        expect(list.releases.filter((release) => release.current)).toHaveLength(1)
        expect((list.releases[0] as ReleaseSummary).current).toBe(true)

        const times = list.releases.map((release) => Date.parse(release.bootedAt))
        expect(times).toEqual([...times].sort((a, b) => b - a))

        const oldest = list.releases[list.releases.length - 1] as ReleaseSummary
        expect(oldest.previousConfigHash).toBeNull()
        expect(list.since).toBe(oldest.bootedAt)

        // The flat totals are DERIVED from the rows rather than carried beside
        // them, so the two cannot disagree — a ledger of three whose total
        // reads four is the kind of defect that survives a 200.
        expect(list.engineMigrations).toBe(
          list.releases.reduce((sum, release) => sum + release.engineMigrationCount, 0)
        )
        expect(list.schemaChanges).toBe(
          list.releases.reduce((sum, release) => sum + release.schemaChangeCount, 0)
        )
      })

      await test.step('ADMIN-RELEASES-LEDGER-002: booting the same configuration again writes nothing', async () => {
        // Re-boot: booting the same configuration again is what writes nothing
        await startServerWithSchema(canaryApp, { adminBootstrap: ADMIN, env: osEnv })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const again = (await (await request.get('/api/admin/releases')).json()) as ListResponse
        expect(again.total).toBe(3)
        expect((again.releases[0] as ReleaseSummary).id).toBe(
          (list.releases[0] as ReleaseSummary).id
        )
      })

      await test.step('ADMIN-RELEASES-LEDGER-004: the baseline names its engine migrations, and a connection-only change derives none', async () => {
        const oldest = list.releases[list.releases.length - 1] as ReleaseSummary
        const baseline = (await (
          await request.get(`/api/admin/releases/${oldest.id}`)
        ).json()) as DetailResponse
        expect(baseline.engineMigrations.length).toBeGreaterThan(0)
        expect(baseline.engineMigrations.every((entry) => entry.statements > 0)).toBe(true)

        const middle = list.releases[1] as ReleaseSummary
        const connectionChange = (await (
          await request.get(`/api/admin/releases/${middle.id}`)
        ).json()) as DetailResponse
        expect(connectionChange.engineMigrations).toEqual([])
        expect(connectionChange.schemaChanges).toEqual([])
      })

      await test.step('ADMIN-RELEASES-LEDGER-008 + ADMIN-RELEASES-LEDGER-009: the diff has two booted sides, and the reverted twin resolves to the newest row', async () => {
        const newest = list.releases[0] as ReleaseSummary
        const middle = list.releases[1] as ReleaseSummary
        const oldest = list.releases[list.releases.length - 1] as ReleaseSummary

        expect(newest.configHash).toBe(oldest.configHash)
        const byHash = (await (
          await request.get(`/api/admin/releases/${newest.configHash}`)
        ).json()) as DetailResponse
        expect(byHash.id).toBe(newest.id)
        expect(byHash.previousConfigHash).toBe(middle.configHash)
        expect(byHash.diff.some((line) => line.startsWith('@@'))).toBe(true)

        const baseline = (await (
          await request.get(`/api/admin/releases/${oldest.id}`)
        ).json()) as DetailResponse
        expect(baseline.diff).toEqual([])
        expect(baseline.previousConfigHash).toBeNull()
      })

      await test.step('ADMIN-RELEASES-LEDGER-006: no credential is at rest, and none crosses the wire', async () => {
        const stored = await executeQuery(
          `SELECT string_agg(snapshot::text || ' ' || derived_ddl::text || ' ' || summary, ' ') AS blob
           FROM system.boot_ledger`
        )
        const atRest = String(stored['blob'] ?? '')

        expect(atRest).toContain(SURVIVES.publicClientId)
        expect(atRest).toContain(SURVIVES.envToken)
        expect(atRest).not.toContain(CANARY.oauthClientSecret)
        expect(atRest).not.toContain(CANARY.bearerToken)
        expect(atRest).not.toContain(CANARY.envResolvedValue)

        const middle = list.releases[1] as ReleaseSummary
        const served = await (await request.get(`/api/admin/releases/${middle.id}`)).text()
        expect(served).not.toContain(CANARY.oauthClientSecret)
        expect(served).not.toContain(CANARY.bearerToken)
        expect(served).not.toContain(CANARY.envResolvedValue)
      })

      await test.step('ADMIN-RELEASES-LEDGER-010 + ADMIN-RELEASES-LEDGER-013: an unknown hash is 404, and neither read is cacheable', async () => {
        const listResponse = await request.get('/api/admin/releases')
        expect(listResponse.headers()['cache-control']).toBe('no-store')

        const newest = list.releases[0] as ReleaseSummary
        const detail = await request.get(`/api/admin/releases/${newest.id}`)
        expect(detail.headers()['cache-control']).toBe('no-store')

        expect((await request.get('/api/admin/releases/0123456789ab')).status()).toBe(404)
      })

      await test.step('ADMIN-RELEASES-LEDGER-005: a boot that adds a table records the derived DDL', async () => {
        // The NEGATIVE half — a boot touching no table derives none — was
        // walked two steps up on the connection-only change. This is the
        // positive half, and it needs a boot that adds one. Placed last of the
        // reading steps because it appends a row: every step above reads the
        // three-boot `list` captured at the top.
        await startServerWithSchema(
          { ...canaryApp, tables: [QUOTES, MATERIALS] },
          { adminBootstrap: ADMIN, env: osEnv }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        const grown = (await (await request.get('/api/admin/releases')).json()) as ListResponse
        const tableAdded = grown.releases[0] as ReleaseSummary
        const detail = (await (
          await request.get(`/api/admin/releases/${tableAdded.id}`)
        ).json()) as DetailResponse

        // The derived DDL names the table and CREATES it.
        const materialsDdl = detail.schemaChanges.filter((change) => change.table === 'materials')
        expect(materialsDdl.length).toBeGreaterThan(0)
        expect(materialsDdl.some((change) => /create\s+table/i.test(change.statement))).toBe(true)
        // AND the row's own count agrees with what the detail carries.
        expect(tableAdded.schemaChangeCount).toBe(detail.schemaChanges.length)
      })

      await test.step('ADMIN-RELEASES-LEDGER-011 + ADMIN-RELEASES-LEDGER-012: the surface is invisible to a member and to an anonymous caller alike', async () => {
        const newest = list.releases[0] as ReleaseSummary

        await createAuthenticatedUser({
          email: 'member@example.com',
          password: 'MemberPass123!',
          name: 'Ledger Member',
        })
        expect((await request.get('/api/admin/releases')).status()).toBe(404)
        expect((await request.get(`/api/admin/releases/${newest.id}`)).status()).toBe(404)

        await request.post('/api/auth/sign-out')
        expect((await request.get('/api/admin/releases')).status()).toBe(404)
        expect((await request.get(`/api/admin/releases/${newest.id}`)).status()).toBe(404)
      })

      // ── Story: ADMIN-RELEASES-LEDGER-REGRESSION-2 ──
      {
        let firstRow: ReleaseSummary | undefined

        await test.step('ADMIN-RELEASES-LEDGER-REGRESSION-2: an operator on a localised, search-indexed app restarts it twice and reads one row holding what they wrote', async () => {
          // GIVEN: the workshop localised and searchable — the configuration that
          // makes `startServer` render before it binds. A SEPARATE regression from
          // the one above rather than two more steps inside it: that test's subject
          // is a credential not crossing the boundary across three deploys, and it
          // boots an app with neither translations nor search. Folding an
          // index-build scenario into it would make its title describe half of what
          // it does.
          await startServerWithSchema(localisedApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-RELEASES-LEDGER-014: the render pass writes no row, so one boot is one row', async () => {
          const response = await request.get('/api/admin/releases')
          expect(response.status()).toBe(200)
          const body = (await response.json()) as ListResponse

          expect(body.total).toBe(1)
          expect(body.releases).toHaveLength(1)

          firstRow = body.releases[0] as ReleaseSummary
          expect(firstRow.current).toBe(true)
          expect(firstRow.previousConfigHash).toBeNull()
          expect(body.currentHash).toBe(firstRow.configHash)
        })

        await test.step('ADMIN-RELEASES-LEDGER-015: the one row holds the configuration as authored, `$t:` unresolved', async () => {
          // At rest, not over the wire: a correct ledger's baseline row has an
          // empty diff by -008 and the detail read never carries the snapshot, so
          // there is no wire field in which a wrong one could be seen at all.
          const counted = await executeQuery(
            `SELECT count(*) AS total_rows,
                  count(*) FILTER (WHERE snapshot::text LIKE '%${LOCALISED.token}%') AS authored_rows
           FROM system.boot_ledger`
          )
          expect(Number(counted['total_rows'] ?? 0)).toBeGreaterThan(0)
          expect(Number(counted['total_rows'] ?? 0)).toBe(Number(counted['authored_rows'] ?? 0))
        })

        await test.step('ADMIN-RELEASES-LEDGER-002: two more identical restarts write nothing, and the hash never alternates', async () => {
          // TWICE, which is what the one-boot assertions above cannot reach. What this
          // guards against is a FLIP-FLOP: two snapshots taking turns, each row's diff
          // undoing the one before it. A single restart can look stable while
          // alternating; a second one cannot.
          // Re-boot: two identical restarts are the subject
          await startServerWithSchema(localisedApp, { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          // Re-boot: two identical restarts are the subject
          await startServerWithSchema(localisedApp, { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })

          const after = (await (await request.get('/api/admin/releases')).json()) as ListResponse
          expect(after.total).toBe(1)
          expect((after.releases[0] as ReleaseSummary).id).toBe(firstRow?.id)
          expect((after.releases[0] as ReleaseSummary).bootedAt).toBe(firstRow?.bootedAt)
          expect(new Set(after.releases.map((release) => release.configHash)).size).toBe(1)
        })

        await test.step('ADMIN-RELEASES-LEDGER-003: a real change on the SAME localised app still writes its row', async () => {
          // The positive control: a capture skipped too widely — on every boot of a
          // search-indexed app, rather than only where nothing started — passes every
          // assertion above, because "no rows at all" is indistinguishable from "one
          // stable row" once you stop looking for the second one.
          await startServerWithSchema(
            { ...localisedApp, version: '1.1.0' },
            { adminBootstrap: ADMIN }
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })

          const grown = (await (await request.get('/api/admin/releases')).json()) as ListResponse
          expect(grown.total).toBe(2)
          const [newest, baseline] = grown.releases as readonly [ReleaseSummary, ReleaseSummary]
          expect(newest.version).toBe('1.1.0')
          expect(newest.previousConfigHash).toBe(baseline.configHash)
          expect(baseline.id).toBe(firstRow?.id)
        })
      }
    }
  )
})
