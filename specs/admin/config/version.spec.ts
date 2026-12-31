/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/config/version`.
 *
 * Source story: docs/user-stories/as-business-admin/config/config-version.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/config/version.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts (`config.version.queried`)
 *
 * Its body is small and it exercises every cross-cutting primitive (RBAC, audit emit,
 * anti-enumeration) at minimum cost.
 *
 * Two tiers — admin / operator.
 * All unauthorized paths return 404, never 401/403.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { configVersionResponseSchema } from '@/domain/models/api/admin/config/version'
import { test, expect, eachDialect } from '@/specs/fixtures'

test.describe('US-ADMIN-CONFIG-VERSION: read Sovrium runtime version & build identity', () => {
  test(
    'ADMIN-CONFIG-VERSION-001: admin role receives 200 with the canonical response shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with auth enabled and an admin bootstrapped via
      // the Better Auth admin plugin's first-user-admin path.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Config Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads `/api/admin/config/version`
      const response = await page.request.get('/api/admin/config/version')

      // THEN: 200 with a body that parses cleanly against the canonical schema
      expect(response.status()).toBe(200)
      const body = await response.json()
      const parsed = decodeOrThrow(configVersionResponseSchema)(body)

      // AND: Every required field is present (parser enforces types/regex; we
      // additionally assert presence so a future schema relaxation does not
      // silently drop a field operators rely on).
      expect(parsed.version).toBeTruthy()
      expect(parsed.commit).toBeTruthy()
      expect(parsed.runtime).toBeTruthy()
      expect(parsed.nodeVersion).toBeTruthy()
      expect(parsed.startedAt).toBeTruthy()
    }
  )

  test(
    'ADMIN-CONFIG-VERSION-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An admin promotes a freshly-created user to `operator`.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Config Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Site Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator signs in and reads the version endpoint
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/config/version')

      // THEN: 200 with the same canonical shape — operators can read.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(configVersionResponseSchema)(await response.json())
      // This test's subject is RBAC (an operator gets the same shape an admin
      // does), not the engine — so it stays on the default boot rather than
      // paying for a second dialect pass. But the boot IS Postgres, so assert
      // that exactly: `/^(postgres|sqlite-aio)$/` here would pass even if the
      // endpoint reported the wrong engine. Cross-dialect coverage of the label
      // itself is ADMIN-CONFIG-VERSION-008.
      expect(parsed.runtime).toBe('postgres')
    }
  )

  test(
    'ADMIN-CONFIG-VERSION-004: unauthenticated caller receives 404 (not 401/403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut }) => {
      // GIVEN: A running Sovrium app with auth enabled, and a fully signed-out
      // page context (defensive: a restart keeps the database and the browser its
      // cookies, so an earlier session could still be valid).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await signOut()

      // WHEN: Unauthenticated caller hits the endpoint
      const response = await page.request.get('/api/admin/config/version')

      // THEN: 404 — the anti-enumeration rule (keystone §6.4) forbids 401/403
      // because either would leak the existence of the admin route surface.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-CONFIG-VERSION-005: member role receives 404 (not 403) per anti-enumeration',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: A running Sovrium app with auth enabled and a signed-in
      // `member` (the default app role — not in the admin tier set
      // {admin, operator}).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })

      // WHEN: A signed-in member tries to read the version endpoint
      const response = await page.request.get('/api/admin/config/version')

      // THEN: 404 — non-admin tiers receive 404, never 403, per anti-enum.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-CONFIG-VERSION-006: response.version is a semver string matching package.json',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A running Sovrium app with an admin bootstrapped.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Config Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the version endpoint
      const response = await page.request.get('/api/admin/config/version')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as Record<string, unknown>

      // THEN: `version` matches the SemVer 2.0 regex used by the response
      // schema. The handler reads from package.json; spec asserts the regex
      // contract rather than the exact string so this test does not break on
      // every release bump.
      expect(typeof body['version']).toBe('string')
      expect(body['version']).toMatch(/^\d+\.\d+\.\d+(-.*)?$/)
    }
  )

  test(
    'ADMIN-CONFIG-VERSION-007: response.commit is a 7-40 char hex string OR the literal "unknown"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped. We do NOT set
      // SOVRIUM_COMMIT_SHA in this test environment — the endpoint must
      // gracefully fall back to the literal `'unknown'` rather than null,
      // empty string, or a thrown error.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Config Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the version endpoint
      const response = await page.request.get('/api/admin/config/version')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as Record<string, unknown>

      // THEN: `commit` is either a hex SHA fragment (7-40 lowercase chars) or
      // the literal string "unknown". Both are valid per the response schema
      // regex; the spec accepts either to avoid coupling to the build
      // pipeline's commit-injection state.
      expect(typeof body['commit']).toBe('string')
      expect(body['commit']).toMatch(/^([0-9a-f]{7,40}|unknown)$/)
    }
  )

  // Parameterized over BOTH engines, and asserted by EQUALITY rather than by a
  // `/^(postgres|sqlite-aio)$/` regex.
  //
  // Every unpinned boot is Postgres, so a two-arm regex would never exercise its
  // `sqlite-aio` arm. A regex satisfied by either arm also cannot detect a WRONG answer:
  // it passes just as happily if a SQLite boot reports `postgres`. Equality against the
  // engine actually booted makes the two cases distinguishable.
  //
  // The label comes from `resolveRuntimeLabel()` in
  // `domain/models/process-env/database/database-dialect.ts` is
  // `parseDatabaseDialectConfig().dialect === 'postgres' ? 'postgres' : 'sqlite-aio'`
  // so the harness's `sqlite` engine is reported to operators as `sqlite-aio`
  // (the AIO single-binary deployment name), never as `sqlite`.
  //
  // The value is derived from `DATABASE_URL` via the resolver above.
  //
  // `@spec` rather than `@regression` is a deliberate deviation from
  // `dialect-parameterize.ts`'s "wrap only @regression" default: this test is a
  // single boot plus one GET — among the cheapest in the suite — and it is the
  // only place the enum's second arm can be earned.
  eachDialect('Runtime label reflects the booted engine', (dialect) => {
    test(
      'ADMIN-CONFIG-VERSION-008: response.runtime is "postgres" or "sqlite-aio"',
      { tag: ['@spec', '@domain:admin'] },
      async ({ page, startServerWithSchema, signIn }) => {
        // GIVEN: A Sovrium app with admin bootstrapped, booted on a KNOWN engine.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            databaseEngine: dialect,
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Config Admin',
            },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // WHEN: Admin reads the version endpoint
        const response = await page.request.get('/api/admin/config/version')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as Record<string, unknown>

        // THEN: `runtime` is exactly the label for the engine this server booted
        // with. No fallback, no "unknown", and no tolerance for the other arm.
        const expectedRuntime = dialect === 'sqlite' ? 'sqlite-aio' : 'postgres'
        expect(body['runtime']).toBe(expectedRuntime)
      }
    )
  })

  test(
    'ADMIN-CONFIG-VERSION-009: response.startedAt is ISO 8601 and stable across calls within a process',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and signed in.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Config Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Two consecutive calls hit the endpoint, separated by a small
      // wall-clock delay sufficient to expose any per-request capture bug.
      const first = await page.request.get('/api/admin/config/version')
      expect(first.status()).toBe(200)
      const firstBody = decodeOrThrow(configVersionResponseSchema)(await first.json())

      // 50ms is enough that a per-handler `new Date()` would produce a
      // different ISO string in `startedAt` (millisecond resolution).
      await page.waitForTimeout(50)

      const second = await page.request.get('/api/admin/config/version')
      expect(second.status()).toBe(200)
      const secondBody = decodeOrThrow(configVersionResponseSchema)(await second.json())

      // THEN: `startedAt` is byte-identical between the two calls — proves
      // the handler captured the boot timestamp at module-import time, not
      // per-request.
      expect(secondBody.startedAt).toBe(firstBody.startedAt)

      // AND: The captured timestamp is a parseable ISO 8601 UTC string.
      const parsedDate = new Date(firstBody.startedAt)
      expect(Number.isNaN(parsedDate.getTime())).toBe(false)
      expect(firstBody.startedAt.endsWith('Z')).toBe(true)
    }
  )

  test(
    'ADMIN-CONFIG-VERSION-010: response sets Cache-Control: no-store',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and signed in.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Config Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the version endpoint
      const response = await page.request.get('/api/admin/config/version')
      expect(response.status()).toBe(200)

      // THEN: `Cache-Control: no-store` — `startedAt` invalidates any shared
      // cache the moment the process restarts; preventing intermediaries from
      // retaining the response is the only correct cache directive here.
      const cacheControl = response.headers()['cache-control']
      expect(cacheControl).toBeDefined()
      expect(cacheControl).toMatch(/no-store/)
    }
  )

  test(
    'ADMIN-CONFIG-VERSION-011: each successful call emits a config.version.queried audit-log entry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A Sovrium app with an admin bootstrapped and an operator
      // promoted via the auth admin plugin. The operator is the actor whose
      // emit we will assert below — using a dedicated operator (not the
      // bootstrapped admin) keeps the actorId filter unambiguous.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Config Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'config-op@example.com',
        password: 'OperatorPass123!',
        name: 'Config Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator reads the version endpoint
      await signIn({ email: 'config-op@example.com', password: 'OperatorPass123!' })
      const versionResponse = await page.request.get('/api/admin/config/version')
      expect(versionResponse.status()).toBe(200)

      // AND: Operator queries the audit log filtered by their actorId so the
      // assertion does not depend on what other audit entries the test setup
      // produced (signups, role changes, sign-ins).
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=config.version.queried`
      )

      // THEN: 200 with at least one matching entry.
      expect(auditResponse.status()).toBe(200)
      const auditBody = (await auditResponse.json()) as {
        items: Array<{
          action: string
          actor: { id: string | null; type: string; role: string }
          resource: { type: string; id: string }
          severity: string
          result: string
        }>
      }
      expect(Array.isArray(auditBody.items)).toBe(true)
      const matching = auditBody.items.filter((e) => e.action === 'config.version.queried')
      expect(matching.length).toBeGreaterThanOrEqual(1)

      // AND: The emitted entry has the canonical shape — actor, resource,
      // severity, and result fields all match the contract documented in the
      // user story.
      const emit = matching[0]!
      expect(emit.action).toBe('config.version.queried')
      expect(emit.actor.id).toBe(opAuth.user.id)
      expect(emit.actor.type).toBe('user')
      expect(emit.actor.role).toBe('operator')
      expect(emit.resource.type).toBe('config')
      expect(emit.resource.id).toBe('version')
      expect(emit.severity).toBe('info')
      expect(emit.result).toBe('success')
    }
  )

  test(
    'ADMIN-CONFIG-VERSION-012: the same actor records one identical role across every audit emit site',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An admin-tier user whose role is NEITHER `admin` NOR `operator`.
      // That distinction is the whole point of this spec. The audit `role` is a
      // coarse three-value trust tier over an OPEN set of app-defined roles, so
      // some coercion is unavoidable — but it must be ONE coercion. `operator`
      // is a fixed point of every candidate mapping, so an operator-role user
      // (which every other spec here uses) cannot detect a divergence. A role
      // that is admin-tier yet not one of the two enum names can: `admin-editor`
      // is admitted onto the admin surface by `resolveDashboardTier` rule 2 and
      // has no enum name of its own, so it must be coerced.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Consistency Admin',
          },
        }
      )
      const editorAuth = await signUp({
        email: 'config-editor@example.com',
        password: 'EditorPass123!',
        name: 'Config Editor',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(editorAuth.user.id, 'admin-editor')

      // WHEN: That one user, in one session, calls two endpoints drawn from the
      // two different audit emit paths — `config.version.queried` and
      // `user.overview.queried`. Both build their actor block the same way.
      await signIn({ email: 'config-editor@example.com', password: 'EditorPass123!' })
      expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)
      expect((await page.request.get('/api/admin/users/overview')).status()).toBe(200)

      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(editorAuth.user.id)}&limit=100`
      )
      expect(auditResponse.status()).toBe(200)
      const auditBody = (await auditResponse.json()) as {
        items: Array<{ action: string; actor: { id: string | null; type: string; role: string } }>
      }

      const versionEmit = auditBody.items.find((e) => e.action === 'config.version.queried')
      const overviewEmit = auditBody.items.find((e) => e.action === 'user.overview.queried')
      expect(versionEmit).toBeDefined()
      expect(overviewEmit).toBeDefined()

      // THEN: Both entries attribute the same person, and record the SAME role.
      // This equality is the invariant: a recorded tier that depends on which
      // endpoint was called is not a coarse label, it is a non-deterministic
      // one, and nothing downstream can read it.
      expect(versionEmit!.actor.id).toBe(editorAuth.user.id)
      expect(overviewEmit!.actor.id).toBe(editorAuth.user.id)
      expect(versionEmit!.actor.role).toBe(overviewEmit!.actor.role)

      // AND: That shared role is `operator` — the human catch-all tier. It is
      // coarse (this user is an `admin-editor`, not a legacy `operator`), which
      // is the accepted cost of a closed enum. What it must never be is
      // `system`: that is the NON-HUMAN sentinel, so pairing it with
      // `type: 'user'` would assert that a person is a background job. Coarse
      // but true beats precise but false.
      expect(versionEmit!.actor.role).toBe('operator')
      expect(overviewEmit!.actor.role).toBe('operator')
      expect(versionEmit!.actor.type).toBe('user')
      expect(overviewEmit!.actor.type).toBe('user')
      expect(versionEmit!.actor.role).not.toBe('system')
      expect(overviewEmit!.actor.role).not.toBe('system')
    }
  )

  test(
    'ADMIN-CONFIG-VERSION-REGRESSION: operator can read config/version and find their own audit entry',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      adminSetRole,
      signOut,
      createAuthenticatedMember,
    }) => {
      // Consolidated workflow: sign-in, fetch version endpoint, parse the
      // canonical response, then cross-check the audit-log emit was produced.
      // This is the operator's smallest plausible end-to-end interaction with
      // the keystone primitives.
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-CONFIG-VERSION-001 (admin 200 full canonical shape) — covered by the read step (admin tier shape uniform across all 3 tiers)
      //   ADMIN-CONFIG-VERSION-002 (operator 200 same shape) — operator is the actor running the entire workflow
      //   ADMIN-CONFIG-VERSION-004 (unauthenticated 404 anti-enum) — asserted by the dedicated @spec; regression keeps operator authenticated
      //   ADMIN-CONFIG-VERSION-005 (member 404 anti-enum) — same gate as 004, asserted by the dedicated @spec
      //   ADMIN-CONFIG-VERSION-006 (semver `version` matches package.json) — covered by the canonical-shape parse step
      //   ADMIN-CONFIG-VERSION-007 (commit is hex or 'unknown' fallback) — covered by the canonical-shape parse step
      //   ADMIN-CONFIG-VERSION-008 (runtime is 'postgres' or 'sqlite-aio') — covered by the canonical-shape parse step
      //   ADMIN-CONFIG-VERSION-009 (startedAt frozen across calls) — covered by the two-call equality step
      //   ADMIN-CONFIG-VERSION-010 (Cache-Control: no-store) — covered by the cache-header assertion step
      //   ADMIN-CONFIG-VERSION-011 (audit emit `config.version.queried`) — covered by the audit-log lookup step
      //   ADMIN-CONFIG-VERSION-012 (one identical actor role across every emit site) — covered by the cross-endpoint consistency step
      let opUserId = ''
      let versionPayload: typeof configVersionResponseSchema.Type

      await test.step('GIVEN: admin bootstraps + operator promoted', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Config Admin',
            },
          }
        )
        const opAuth = await signUp({
          email: 'regression-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Operator',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id
      })

      await test.step('ADMIN-CONFIG-VERSION-001: the admin tier reads /api/admin/config/version and gets 200 with the canonical shape', async () => {
        // The admin session from the GIVEN step is still live, so the canonical
        // shape is asserted for the admin tier itself rather than inferred from
        // the operator read below.
        const adminResponse = await page.request.get('/api/admin/config/version')
        expect(adminResponse.status()).toBe(200)
        const adminPayload = decodeOrThrow(configVersionResponseSchema)(await adminResponse.json())
        expect(adminPayload.version).toMatch(/^\d+\.\d+\.\d+(-.*)?$/)
        expect(adminPayload.runtime).toBe('postgres')
      })

      await test.step('ADMIN-CONFIG-VERSION-002 + ADMIN-CONFIG-VERSION-010: the operator tier reads /api/admin/config/version, getting the SAME canonical shape under Cache-Control: no-store', async () => {
        await signIn({ email: 'regression-op@example.com', password: 'OperatorPass123!' })

        const versionResponse = await page.request.get('/api/admin/config/version')
        expect(versionResponse.status()).toBe(200)
        expect(versionResponse.headers()['cache-control']).toMatch(/no-store/)
        versionPayload = decodeOrThrow(configVersionResponseSchema)(await versionResponse.json())
      })

      await test.step('ADMIN-CONFIG-VERSION-006 + ADMIN-CONFIG-VERSION-007 + ADMIN-CONFIG-VERSION-008: the response carries the canonical operator-grade reflection — a SemVer version, a hex-or-unknown commit, and the real runtime', () => {
        expect(versionPayload.version).toMatch(/^\d+\.\d+\.\d+(-.*)?$/)
        expect(versionPayload.commit).toMatch(/^([0-9a-f]{7,40}|unknown)$/)
        // Unpinned boot ⇒ Postgres. Asserted by equality for the same reason as
        // VERSION-002: a two-arm regex cannot detect a wrong engine.
        expect(versionPayload.runtime).toBe('postgres')
        expect(versionPayload.nodeVersion.length).toBeGreaterThan(0)
        expect(new Date(versionPayload.startedAt).toISOString()).toBe(versionPayload.startedAt)
      })

      await test.step('ADMIN-CONFIG-VERSION-009 + ADMIN-CONFIG-VERSION-011: startedAt is frozen across calls, and the config.version.queried entry is queryable via the admin log', async () => {
        // ADMIN-CONFIG-VERSION-009: a per-request `new Date()` would move this
        // across a 50ms gap; a boot-time capture cannot.
        const firstStartedAt = versionPayload.startedAt
        expect(firstStartedAt.endsWith('Z')).toBe(true)
        expect(new Date(firstStartedAt).toISOString()).toBe(firstStartedAt)
        await page.waitForTimeout(50)
        const second = await page.request.get('/api/admin/config/version')
        expect(second.status()).toBe(200)
        expect(decodeOrThrow(configVersionResponseSchema)(await second.json()).startedAt).toBe(
          firstStartedAt
        )

        const auditResponse = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=config.version.queried`
        )
        expect(auditResponse.status()).toBe(200)
        const auditBody = (await auditResponse.json()) as {
          items: Array<{
            action: string
            actor: { id: string | null; role: string }
            resource: { type: string; id: string }
            severity: string
            result: string
          }>
        }
        const matching = auditBody.items.find(
          (e) => e.action === 'config.version.queried' && e.actor.id === opUserId
        )
        expect(matching).toBeDefined()
        expect(matching!.actor.role).toBe('operator')
        expect(matching!.resource.type).toBe('config')
        expect(matching!.resource.id).toBe('version')
        expect(matching!.severity).toBe('info')
        expect(matching!.result).toBe('success')
      })

      await test.step('ADMIN-CONFIG-VERSION-012: the same actor records one identical role across every audit emit site', async () => {
        // The operator above cannot detect a divergence: `operator` is a
        // fixed point of every candidate coercion. An `admin-editor` is
        // admin-tier yet has no name in the three-value role enum, so it must
        // be coerced — and every emit site must coerce it identically.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const editorAuth = await signUp({
          email: 'regression-editor@example.com',
          password: 'EditorPass123!',
          name: 'Regression Editor',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await adminSetRole(editorAuth.user.id, 'admin-editor')

        await signIn({ email: 'regression-editor@example.com', password: 'EditorPass123!' })
        expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)
        expect((await page.request.get('/api/admin/users/overview')).status()).toBe(200)

        const auditResponse = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(editorAuth.user.id)}&limit=100`
        )
        expect(auditResponse.status()).toBe(200)
        const auditBody = (await auditResponse.json()) as {
          items: Array<{ action: string; actor: { type: string; role: string } }>
        }
        const versionEmit = auditBody.items.find((e) => e.action === 'config.version.queried')
        const overviewEmit = auditBody.items.find((e) => e.action === 'user.overview.queried')
        expect(versionEmit).toBeDefined()
        expect(overviewEmit).toBeDefined()

        // The equality is the invariant; `operator` is the agreed target. A
        // `system` role here would pair the non-human sentinel with
        // `type: 'user'` — asserting a person is a background job.
        expect(versionEmit!.actor.role).toBe(overviewEmit!.actor.role)
        expect(versionEmit!.actor.role).toBe('operator')
        expect(overviewEmit!.actor.role).toBe('operator')
        expect(versionEmit!.actor.type).toBe('user')
        expect(overviewEmit!.actor.type).toBe('user')
      })

      await test.step('ADMIN-CONFIG-VERSION-005 + ADMIN-CONFIG-VERSION-004: a plain member AND a signed-out caller both get 404 — never 403 or 401', async () => {
        // Runs last: the member sign-in and the sign-out both end the session
        // the steps above depend on.
        await createAuthenticatedMember({
          email: 'regression-version-member@example.com',
          password: 'MemberPass123!',
          name: 'Regression Version Member',
        })
        const memberResponse = await page.request.get('/api/admin/config/version')
        expect(memberResponse.status()).toBe(404)

        await signOut()
        const anonResponse = await page.request.get('/api/admin/config/version')
        expect(anonResponse.status()).toBe(404)
      })
    }
  )
})
