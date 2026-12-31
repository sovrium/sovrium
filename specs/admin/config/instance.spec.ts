/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/instance` — the facts the console's `/api` and
 * `/mcp` docs pages compose themselves from.
 *
 * Source story: docs/user-stories/as-business-admin/admin/config/instance.md
 * Schema: src/domain/models/api/admin/instance/instance.ts
 *
 * The endpoint is a read operation in
 * `src/application/use-cases/admin/developer-read-operations.ts`, mounted by
 * `src/presentation/api/admin/read-operation-routes.ts`, over
 * `src/application/use-cases/admin/config/instance-facts.ts`.
 *
 * ─── WHAT THIS ENDPOINT IS FOR ──────────────────────────────────────────────
 *
 * Two console surfaces print addresses and commands an operator pastes into a
 * shell, and every one of them is a function of the running app. A preset page cannot
 * compute those values, so this endpoint publishes them and both pages are authored
 * config.
 *
 * ─── THE ASSERTION THAT MATTERS MOST IS THE ABSENCE ─────────────────────────
 *
 * DEC-117 rules that an admin read endpoint publishes FACTS and never a string
 * the console would otherwise have composed. `-004` is the only spec here that
 * pins that ruling at the HTTP boundary, and it is written as an absence — so
 * it needs the positive controls it carries: the same response must be shown to
 * hold the facts those strings would have been built from, or "the payload has
 * no curl" would pass equally well against an empty body or a 404.
 *
 * ─── ORIGIN RESOLUTION IS INHERITED, NOT INVENTED ───────────────────────────
 *
 * `origin` follows this order: `BASE_URL`, else the proxy-set forwarding headers, else
 * the request URL. The resolver is the one MCP sign-in uses (`api/mcp/auth.ts`), and
 * `-001` asserts the BEHAVIOUR (a declared public origin wins over the internal request
 * one) rather than which helper is called.
 */

import { rm } from 'node:fs/promises'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { instanceFactsResponseSchema } from '@/domain/models/api/admin/instance'
import { test, expect } from '@/specs/fixtures'
import {
  ageKeptCheck,
  checkingServerEnv,
  CURRENT_VERSION,
  expectInstanceReleaseStatus,
  expectReleaseStatusKept,
  FAKE_VERSION,
  freshHome,
  OLD_WEBHOOK_ADVISORY,
  RATE_LIMITED_REPLY,
  RATE_LIMIT_RESET_EPOCH_SECONDS,
  SESSION_ADVISORY,
  startReleaseServer,
  UNFIXED_UPLOAD_ADVISORY,
} from '@/specs/helpers/release-host'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Instance Admin' }

/**
 * A client-portal-shaped app: four tables in a deliberate NON-alphabetical order (so
 * "declaration order" and "sorted" are distinguishable outcomes), each of them
 * five MCP tools with no AI-specific key, and the API-key opt-in on.
 */
const partnerApp = {
  name: 'instance-facts-app',
  version: '2.1.0',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [
    { name: 'zclients', fields: [{ name: 'email', type: 'single-line-text' }] },
    { name: 'plans', fields: [{ name: 'title', type: 'single-line-text' }] },
    { name: 'projets', fields: [{ name: 'title', type: 'single-line-text' }] },
    {
      name: 'demandes',
      fields: [{ name: 'subject', type: 'single-line-text' }],
    },
  ],
} as const

/** A minimal app: no tables, no automations, no API keys, so no MCP tool. */
const bareApp = {
  name: 'bare-instance-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/** What the release check found, without its dates. */
const releaseFacts = ({
  releaseStatus,
  latestVersion,
  securityAdvisories,
}: Readonly<Record<string, unknown>>) => ({
  releaseStatus,
  latestVersion,
  securityAdvisories,
})

/** An ISO instant of the raw body, in epoch milliseconds. */
const instantOf = (value: unknown): number => Date.parse(String(value))

test.describe('US-ADMIN-CONFIG-INSTANCE: the facts the Developers docs pages compose themselves from', () => {
  test(
    'ADMIN-CONFIG-INSTANCE-001: admin receives the resolved origin, the declared tables in declaration order, and the counts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a four-table app with API keys on, admin signed in AND on a
      // served page. The navigation is what gives `page.url()` a real origin to
      // compare against below — `signIn` posts through `page.request` and never
      // navigates, so without it the page sits on `about:blank`, whose origin is
      // the string "null" and would make the comparison assert nothing.
      await startServerWithSchema(partnerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the admin reads the instance facts
      const response = await page.request.get('/api/admin/instance')

      // THEN: 200 with a body that parses against the canonical contract
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(instanceFactsResponseSchema)(await response.json())

      // AND: the origin is the one the browser actually reached the console on
      expect(parsed.origin).toBe(new URL(page.url()).origin)
      // AND: it carries no trailing slash, because the config composes
      // "$record.origin/api" from it and a double slash is a different path
      expect(parsed.origin.endsWith('/')).toBe(false)

      // AND: the tables are in DECLARATION order, not sorted. `zclients` is
      // first in the config and last alphabetically, so the two outcomes are
      // distinguishable — the operator's own grouping is information.
      expect(parsed.tables.map((table) => table.name)).toEqual([
        'zclients',
        'plans',
        'projets',
        'demandes',
      ])
      expect(parsed.tableCount).toBe(4)

      // AND: the example table is the FIRST declared one, so every single-call
      // example on the page names the same table as the folded block's first line
      expect(parsed.exampleTable).toBe('zclients')

      // AND: the declared opt-ins and version are reported as facts
      expect(parsed.apiKeysEnabled).toBe(true)
      expect(parsed.version).toBe('2.1.0')

      // AND: the per-category MCP counts cover every table — five operations
      // each, four tables, no AI-specific key — and no manual automation. These
      // are what the MCP page's category headings gate on, so a wrong count
      // hides a populated section.
      expect(parsed.mcpToolCount).toBe(20)
      expect(parsed.mcpToolCountTable).toBe(20)
      expect(parsed.mcpToolCountAutomation).toBe(0)
    }
  )

  test(
    'ADMIN-CONFIG-INSTANCE-002: a declared BASE_URL wins over the internal request origin, and an http loopback origin reports the native application type',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the zero-config self-hosted posture — no BASE_URL, so the origin
      // resolves from the request, which the harness serves over http loopback
      await startServerWithSchema(partnerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the facts
      const loopback = decodeOrThrow(instanceFactsResponseSchema)(
        await (await page.request.get('/api/admin/instance')).json()
      )

      // THEN: the application type is `native`. RFC 8252 §7.3 permits an http
      // loopback redirect URI only for a native client; omitting the field
      // defaults a client to `web`, which the authorization server refuses
      // `400 invalid_redirect_uri` — so a console printing a registration body
      // without this fact hands the operator a command that cannot work.
      expect(new URL(loopback.origin).protocol).toBe('http:')
      expect(loopback.oauthApplicationType).toBe('native')

      // WHEN: the same app is booted behind a declared public origin. Loopback
      // but on a different host+port than the harness serves on: loopback keeps
      // the transport posture relaxed so the browser still holds the session,
      // while the differing host+port makes "BASE_URL won" and "the request
      // origin won" two distinguishable outcomes.
      const PUBLIC_ORIGIN = 'http://127.0.0.1:9098'
      await startServerWithSchema(partnerApp, {
        adminBootstrap: ADMIN,
        env: { BASE_URL: PUBLIC_ORIGIN },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const requestOrigin = new URL(page.url()).origin
      // Positive control: the two candidate origins really differ, so the
      // assertion below can tell which one the endpoint chose.
      expect(requestOrigin).not.toBe(PUBLIC_ORIGIN)

      // THEN: the declared public origin wins outright. Behind a reverse proxy
      // the request the server sees is the internal one, and documenting it
      // would hand a developer an unreachable host.
      const declared = decodeOrThrow(instanceFactsResponseSchema)(
        await (await page.request.get('/api/admin/instance')).json()
      )
      expect(declared.origin).toBe(PUBLIC_ORIGIN)
    }
  )

  test(
    'ADMIN-CONFIG-INSTANCE-003: an anonymous caller receives 404, never 401 or 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an auth-enabled app with nobody signed in
      await startServerWithSchema(partnerApp)

      // WHEN: an anonymous caller probes the endpoint
      const response = await page.request.get('/api/admin/instance')

      // THEN: 404. A 401 would confirm that this address exists and answers to
      // an admin — an inventory of what an instance runs is a useful map to
      // anyone deciding whether to keep attacking (rule S1).
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-CONFIG-INSTANCE-004: the payload carries no rendered curl, joined example, or heading — only the facts they would be built from',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the app whose two docs pages print exactly those artifacts
      await startServerWithSchema(partnerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the facts
      const response = await page.request.get('/api/admin/instance')
      const body = await response.text()
      const parsed = decodeOrThrow(instanceFactsResponseSchema)(JSON.parse(body))

      // POSITIVE CONTROLS FIRST. The absences below are worthless without them:
      // a 404 or an empty body would satisfy every `not.toContain` on its own.
      // These are the facts each refused string would have been composed from.
      expect(parsed.origin.length).toBeGreaterThan(0)
      expect(parsed.oauthApplicationType).toBe('native')
      expect(parsed.exampleTable).toBe('zclients')
      expect(parsed.tables).toHaveLength(4)

      // THEN: no command the console prints crosses the wire. `/api/admin/*` is
      // in the published OpenAPI document, so a rendered curl would freeze a
      // comment line, its backslash continuations and its quoting into a
      // contract other readers depend on — and could never be translated,
      // because `$t:` substitution runs over `props` and not over a payload.
      expect(body).not.toContain('curl')
      expect(body).not.toContain('$SOVRIUM_SESSION')

      // AND: no joined example list. The API page folds one line per table in
      // CONFIG, from `tables` above.
      expect(body).not.toContain('GET  /api/tables')

      // AND: no composed address. `${origin}/api` and `${origin}/mcp` are one
      // substitution each; publishing them would be the endpoint doing the
      // page's job.
      expect(body).not.toContain(`${parsed.origin}/api`)
      expect(body).not.toContain(`${parsed.origin}/mcp`)

      // AND: no heading the console names its own grouping with. "Data",
      // "Actions" and "Automations" exist nowhere but on that page.
      expect(body).not.toContain('Available tools')
      expect(body).not.toContain('No tools exposed yet')
    }
  )

  test(
    'ADMIN-CONFIG-INSTANCE-006: the endpoint names the engine version apart from the app version, and a newer release by its version and the time it was checked',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app at 2.1.0 on an engine a newer release exists for, and a
      // published advisory that covers neither
      const release = await startReleaseServer({
        withChecksum: false,
        advisories: [OLD_WEBHOOK_ADVISORY],
      })
      const home = await freshHome()
      const before = Date.now()
      try {
        await startServerWithSchema(partnerApp, {
          mode: 'spawn',
          adminBootstrap: ADMIN,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the check has answered and the admin reads the instance
        const facts = await expectInstanceReleaseStatus(page.request, 'update-available')

        // THEN: the two versions are told apart
        expect(facts['version']).toBe('2.1.0')
        expect(facts['engineVersion']).toBe(CURRENT_VERSION)

        // AND: the newest release and the check are facts, bare of any `v`
        expect(facts['latestVersion']).toBe(FAKE_VERSION)
        const checkedAt = Date.parse(String(facts['releaseCheckedAt']))
        expect(checkedAt).toBeGreaterThanOrEqual(before)
        expect(checkedAt).toBeLessThanOrEqual(Date.now())

        // AND: the advisories were read, and none covers this version
        expect(facts['securityAdvisories']).toEqual([])
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-CONFIG-INSTANCE-007: a security update lists each advisory covering the running version, gravest first, with the release that fixes it or null',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: one moderate advisory for old versions, one covering this one
      // with no fix, and a graver one a newer release fixes
      const release = await startReleaseServer({
        withChecksum: false,
        advisories: [
          OLD_WEBHOOK_ADVISORY,
          UNFIXED_UPLOAD_ADVISORY,
          { ...SESSION_ADVISORY, severity: 'critical' },
        ],
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(bareApp, {
          mode: 'spawn',
          adminBootstrap: ADMIN,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the check has answered and the admin reads the instance
        const facts = await expectInstanceReleaseStatus(page.request, 'security-update')

        // THEN: exactly the two covering ones, as they were published
        expect(facts['securityAdvisories']).toEqual([
          {
            id: 'GHSA-r7q2-4m8x-9vfc',
            severity: 'critical',
            summary: 'Session cookie accepted after sign-out',
            url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-r7q2-4m8x-9vfc',
            fixedIn: FAKE_VERSION,
          },
          {
            id: 'GHSA-m3x7-w9rq-c2jh',
            severity: 'high',
            summary: 'Uploaded SVG served with an executable content type',
            url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-m3x7-w9rq-c2jh',
            fixedIn: null,
          },
        ])
        expect(facts['latestVersion']).toBe(FAKE_VERSION)
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-CONFIG-INSTANCE-008: what the check could not read is left out, never filled in: no newest version when it is unknown, no advisory list when the advisories were refused',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      const refusing = await startReleaseServer({
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const halfReading = await startReleaseServer({
        withChecksum: false,
        advisoriesReply: RATE_LIMITED_REPLY,
      })
      const homes = [await freshHome(), await freshHome()] as const
      try {
        // GIVEN: a release host that will not name its newest release
        await startServerWithSchema(bareApp, {
          mode: 'spawn',
          adminBootstrap: ADMIN,
          env: checkingServerEnv(refusing, homes[0]),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the check has failed and the admin reads the instance
        const unknown = await expectInstanceReleaseStatus(page.request, 'unknown')

        // THEN: it says when it tried, and invents neither fact
        expect(typeof unknown['releaseCheckedAt']).toBe('string')
        expect(unknown['engineVersion']).toBe(CURRENT_VERSION)
        expect('latestVersion' in unknown).toBe(false)
        expect('securityAdvisories' in unknown).toBe(false)

        // WHEN: the host names a newer release but refuses the advisories
        await startServerWithSchema(bareApp, {
          mode: 'spawn',
          adminBootstrap: ADMIN,
          stopPreviousFirst: true,
          env: checkingServerEnv(halfReading, homes[1]),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const half = await expectInstanceReleaseStatus(page.request, 'update-available')

        // THEN: the release is named, and the advisories are absent rather
        // than an empty list, which would say none covers this version
        expect(half['latestVersion']).toBe(FAKE_VERSION)
        expect('securityAdvisories' in half).toBe(false)
      } finally {
        await refusing.close()
        await halfReading.close()
        await Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })))
      }
    }
  )

  test(
    'ADMIN-CONFIG-INSTANCE-009: with the release check switched off, the endpoint still names the engine version, and says nothing about releases',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance whose release check is switched off
      await startServerWithSchema(bareApp, {
        adminBootstrap: ADMIN,
        env: { SOVRIUM_UPDATE_CHECK: 'off' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the instance
      const response = await page.request.get('/api/admin/instance')
      const facts = (await response.json()) as Readonly<Record<string, unknown>>

      // THEN: the engine version is a fact of its own, check or no check
      expect(facts['engineVersion']).toBe(CURRENT_VERSION)

      // AND: no word on releases, not even `unknown`: nothing was checked
      expect(
        ['releaseStatus', 'releaseCheckedAt', 'latestVersion', 'securityAdvisories'].filter(
          (key) => key in facts
        )
      ).toEqual([])
    }
  )

  test(
    'ADMIN-CONFIG-INSTANCE-010: a check that fails after an alert was found leaves its facts and their date as they were, and is dated apart, across a restart and until a check answers',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      const alerting = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const refusing = await startReleaseServer({
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const home = await freshHome()
      const boot = async (release: { readonly host: string }): Promise<number> => {
        const since = Date.now()
        await startServerWithSchema(bareApp, {
          mode: 'spawn',
          adminBootstrap: ADMIN,
          stopPreviousFirst: true,
          env: checkingServerEnv(release, home),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        return since
      }
      const HOURS_25 = 25 * 60 * 60 * 1000
      try {
        // GIVEN: an alert found a day ago, by a check that did not fail
        await boot(alerting)
        const found = await expectInstanceReleaseStatus(page.request, 'security-update')
        expect('releaseCheckFailedAt' in found).toBe(false)
        await ageKeptCheck(home, 25)

        // WHEN: the next check is refused
        const failed = await expectReleaseStatusKept(
          page.request,
          'security-update',
          await boot(refusing)
        )

        // THEN: every fact is the earlier check's, and so is its date
        expect(releaseFacts(failed)).toEqual(releaseFacts(found))
        expect(instantOf(failed['releaseCheckedAt'])).toBe(
          instantOf(found['releaseCheckedAt']) - HOURS_25
        )

        // WHEN: the instance restarts within the day of the failed check
        const asked = refusing.requests.length
        await boot(refusing)
        const restarted = await expectInstanceReleaseStatus(page.request, 'security-update')

        // THEN: it knows the same, by the same two instants, and asked nothing
        expect(releaseFacts(restarted)).toEqual(releaseFacts(found))
        expect(restarted['releaseCheckedAt']).toBe(failed['releaseCheckedAt'])
        expect(restarted['releaseCheckFailedAt']).toBe(failed['releaseCheckFailedAt'])
        expect(refusing.requests).toHaveLength(asked)

        // WHEN: a day later a check answers again
        await ageKeptCheck(home, 25)
        const since = await boot(alerting)
        await expect
          .poll(async () => {
            const facts = await expectInstanceReleaseStatus(page.request, 'security-update')
            return instantOf(facts['releaseCheckedAt']) >= since
          })
          .toBe(true)

        // THEN: the alert dates from it, and no failure is left standing
        const answered = await expectInstanceReleaseStatus(page.request, 'security-update')
        expect('releaseCheckFailedAt' in answered).toBe(false)
      } finally {
        await Promise.all([alerting, refusing].map((release) => release.close()))
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-CONFIG-INSTANCE-REGRESSION: an operator reads every fact the two docs pages compose themselves from, across a populated and a bare app',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('ADMIN-CONFIG-INSTANCE-001: the populated app reports its origin, tables and counts', async () => {
        await startServerWithSchema(partnerApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        // Navigate before comparing against `page.url()`: `signIn` posts
        // through `page.request` and leaves the page on `about:blank`.
        await page.goto('/_admin')
        const parsed = decodeOrThrow(instanceFactsResponseSchema)(
          await (await page.request.get('/api/admin/instance')).json()
        )
        expect(parsed.origin).toBe(new URL(page.url()).origin)
        expect(parsed.tables.map((table) => table.name)).toEqual([
          'zclients',
          'plans',
          'projets',
          'demandes',
        ])
        expect(parsed.mcpToolCount).toBe(20)
        expect(parsed.mcpToolCountTable).toBe(20)
      })

      await test.step('ADMIN-CONFIG-INSTANCE-002: the loopback origin reports the native application type', async () => {
        const parsed = decodeOrThrow(instanceFactsResponseSchema)(
          await (await page.request.get('/api/admin/instance')).json()
        )
        expect(parsed.oauthApplicationType).toBe('native')
      })

      await test.step('ADMIN-CONFIG-INSTANCE-004: no rendered command or heading crosses the wire', async () => {
        const body = await (await page.request.get('/api/admin/instance')).text()
        expect(body).toContain('oauthApplicationType')
        expect(body).not.toContain('curl')
        expect(body).not.toContain('GET  /api/tables')
      })

      await test.step('ADMIN-CONFIG-INSTANCE-005: the instance read names when this instance booted, which database engine and storage provider it runs on and which AI provider it would call, and no address or key of any of them', async () => {
        const first = (await (await page.request.get('/api/admin/instance')).json()) as Readonly<
          Record<string, unknown>
        >
        const second = (await (await page.request.get('/api/admin/instance')).json()) as Readonly<
          Record<string, unknown>
        >
        expect(Date.parse(first['bootedAt'] as string)).toBeLessThanOrEqual(
          Date.parse(first['generatedAt'] as string)
        )
        expect(second['bootedAt']).toBe(first['bootedAt'])
        expect(first['database']).toBe('postgresql')
        const { provider } = (await (
          await page.request.get('/api/admin/storage/status')
        ).json()) as { readonly provider: string }
        expect(first['storage']).toBe(provider)
        expect(first['aiProvider']).toBeNull()
        expect(JSON.stringify(first)).not.toMatch(
          /postgres(ql)?:\/\/|password|secret|apiKey"|accessKey/i
        )
      })

      await test.step('ADMIN-CONFIG-INSTANCE-001: a bare app reports zeroes and nulls, never an error', async () => {
        // The zero-config posture is the COMMON one, and it is the state the
        // console's own gates are written against: `exampleTable` is null
        // rather than absent so a config predicate has a value to compare.
        await startServerWithSchema(bareApp, {
          adminBootstrap: ADMIN,
          env: { SOVRIUM_UPDATE_CHECK: 'off' },
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const parsed = decodeOrThrow(instanceFactsResponseSchema)(
          await (await page.request.get('/api/admin/instance')).json()
        )
        expect(parsed.tables).toEqual([])
        expect(parsed.tableCount).toBe(0)
        expect(parsed.exampleTable).toBeNull()
        expect(parsed.version).toBeNull()
        expect(parsed.apiKeysEnabled).toBe(false)
        expect(parsed.mcpToolCount).toBe(0)
      })

      await test.step('ADMIN-CONFIG-INSTANCE-009: with the release check off, it names the engine version and says nothing about releases', async () => {
        const facts = (await (await page.request.get('/api/admin/instance')).json()) as Readonly<
          Record<string, unknown>
        >
        expect(facts['engineVersion']).toBe(CURRENT_VERSION)
        expect(
          ['releaseStatus', 'releaseCheckedAt', 'latestVersion', 'securityAdvisories'].filter(
            (key) => key in facts
          )
        ).toEqual([])
      })

      // One boot per distinct answer of the release host: what a server says
      // about releases is fixed when it checks.
      type Facts = Readonly<Record<string, unknown>>
      type ReleaseHost = Parameters<typeof startReleaseServer>[0]
      const readOn = async (
        home: string,
        host: ReleaseHost,
        read: (since: number) => Promise<Facts>
      ): Promise<Facts> => {
        const release = await startReleaseServer(host)
        const since = Date.now()
        try {
          await startServerWithSchema(partnerApp, {
            mode: 'spawn',
            adminBootstrap: ADMIN,
            stopPreviousFirst: true,
            env: checkingServerEnv(release, home),
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          return await read(since)
        } finally {
          await release.close()
        }
      }
      const readChecked = async (
        host: ReleaseHost,
        level: Parameters<typeof expectInstanceReleaseStatus>[1]
      ): Promise<Facts> => {
        const home = await freshHome()
        try {
          return await readOn(home, host, () => expectInstanceReleaseStatus(page.request, level))
        } finally {
          await rm(home, { recursive: true, force: true })
        }
      }
      const refusing: ReleaseHost = {
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      }

      await test.step('ADMIN-CONFIG-INSTANCE-006: a newer release is named apart from the app version, with an empty advisory list', async () => {
        const facts = await readChecked(
          { withChecksum: false, advisories: [OLD_WEBHOOK_ADVISORY] },
          'update-available'
        )
        expect(facts['version']).toBe('2.1.0')
        expect(facts['engineVersion']).toBe(CURRENT_VERSION)
        expect(facts['latestVersion']).toBe(FAKE_VERSION)
        expect(Date.parse(String(facts['releaseCheckedAt']))).toBeLessThanOrEqual(Date.now())
        expect(facts['securityAdvisories']).toEqual([])
      })

      const alertedHome = await freshHome()
      try {
        const found =
          await test.step('ADMIN-CONFIG-INSTANCE-007: the covering advisories, gravest first, with their fix or null', async () => {
            const facts = await readOn(
              alertedHome,
              {
                withChecksum: false,
                advisories: [
                  OLD_WEBHOOK_ADVISORY,
                  UNFIXED_UPLOAD_ADVISORY,
                  { ...SESSION_ADVISORY, severity: 'critical' },
                ],
              },
              () => expectInstanceReleaseStatus(page.request, 'security-update')
            )
            expect(facts['securityAdvisories']).toMatchObject([
              { id: 'GHSA-r7q2-4m8x-9vfc', severity: 'critical', fixedIn: FAKE_VERSION },
              { id: 'GHSA-m3x7-w9rq-c2jh', severity: 'high', fixedIn: null },
            ])
            expect('releaseCheckFailedAt' in facts).toBe(false)
            return facts
          })

        await test.step('ADMIN-CONFIG-INSTANCE-010: a later failed check leaves those facts and their date, and is dated apart', async () => {
          await ageKeptCheck(alertedHome, 25)
          const failed = await readOn(alertedHome, refusing, (since) =>
            expectReleaseStatusKept(page.request, 'security-update', since)
          )
          expect(releaseFacts(failed)).toEqual(releaseFacts(found))
          expect(instantOf(failed['releaseCheckedAt'])).toBe(
            instantOf(found['releaseCheckedAt']) - 25 * 60 * 60 * 1000
          )
        })
      } finally {
        await rm(alertedHome, { recursive: true, force: true })
      }

      await test.step('ADMIN-CONFIG-INSTANCE-008: what the check could not read is left out', async () => {
        const unknown = await readChecked(refusing, 'unknown')
        expect(typeof unknown['releaseCheckedAt']).toBe('string')
        expect('latestVersion' in unknown).toBe(false)
        expect('securityAdvisories' in unknown).toBe(false)
        const half = await readChecked(
          { withChecksum: false, advisoriesReply: RATE_LIMITED_REPLY },
          'update-available'
        )
        expect(half['latestVersion']).toBe(FAKE_VERSION)
        expect('securityAdvisories' in half).toBe(false)
      })

      // LAST, because it drops the session. Signing OUT is what makes the
      // caller anonymous: a second `startServerWithSchema` leaves the session intact
      // (the request context keeps its cookie and the store survives the boot).
      // `schema.spec.ts` makes its own anti-enumeration step anonymous the same way.
      await test.step('ADMIN-CONFIG-INSTANCE-003: an anonymous caller gets 404, never 401 or 403', async () => {
        await page.request.post('/api/auth/sign-out').catch(() => undefined)
        const anonymous = await page.request.get('/api/admin/instance')
        expect(anonymous.status()).toBe(404)
      })
    }
  )
})

// ============================================================================
// What the instance runs on (ADMIN-CONFIG-INSTANCE-005)
//
// The console says when the instance booted, and which database, storage and AI
// provider it runs on. Each is known to the running process (the boot ledger, the
// resolved database URL, the storage status, the AI precedence resolver); the instance
// read publishes them as facts, never as a sentence and never as a secret.
// ============================================================================

test.describe('US-ADMIN-CONFIG-INSTANCE: what the instance runs on', () => {
  test(
    'ADMIN-CONFIG-INSTANCE-005: the instance read names when this instance booted, which database engine and storage provider it runs on and which AI provider it would call, and no address or key of any of them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a booted app with no AI feature declared, and its admin signed in
      const beforeBoot = Date.now()
      await startServerWithSchema(partnerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the instance facts twice
      const read = async () => {
        const response = await page.request.get('/api/admin/instance')
        expect(response.status()).toBe(200)
        return (await response.json()) as Readonly<Record<string, unknown>>
      }
      const first = await read()
      const second = await read()

      // THEN: the instance says when it booted: after the test began, before
      // the read, and the same instant on every read until it boots again
      expect(typeof first['bootedAt']).toBe('string')
      const booted = Date.parse(first['bootedAt'] as string)
      expect(booted).toBeGreaterThanOrEqual(beforeBoot - 1000)
      expect(booted).toBeLessThanOrEqual(Date.parse(first['generatedAt'] as string))
      expect(second['bootedAt']).toBe(first['bootedAt'])

      // AND: it names its database engine by its word, the one a DATABASE_URL
      // selects (the E2E harness boots PostgreSQL by default)
      expect(first['database']).toBe('postgresql')

      // AND: its storage provider, the same word the storage status reads
      const storage = await page.request.get('/api/admin/storage/status')
      expect(storage.status()).toBe(200)
      const { provider } = (await storage.json()) as { readonly provider: string }
      expect(first['storage']).toBe(provider)

      // AND: no AI provider, for an app that declares nothing that calls one
      expect(first['aiProvider']).toBeNull()

      // AND: none of them is carried as an address or a credential
      const serialised = JSON.stringify(first)
      expect(serialised).not.toMatch(/postgres(ql)?:\/\/|password|secret|apiKey"|accessKey/i)
    }
  )
})
