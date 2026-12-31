/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/config/reflection` and
 * `GET /api/admin/config/declarations` — the record and the rows the console's
 * Schema explorer binds, so that page can be configuration.
 *
 * Source story: docs/user-stories/as-business-admin/admin/config/reflection.md
 * Schema: src/domain/models/api/admin/config/reflection.ts
 *
 * Both endpoints are read operations in
 * `src/application/use-cases/admin/developer-read-operations.ts`, mounted by
 * `src/presentation/api/admin/read-operation-routes.ts`, over
 * `src/application/use-cases/admin/config/config-reflection.ts`.
 *
 * ─── WHY TWO ADDRESSES ──────────────────────────────────────────────────────
 *
 * The single-endpoint shape answers `?family=tables` with the declarations
 * alone and the bare address with the declarations PLUS the serialized config —
 * a response whose shape depends on a query parameter. The alternative,
 * returning the serialized config on every family read, sends the whole
 * configuration seven times to render one page.
 *
 * ─── THE COUNTS ARE THE POINT, NOT DECORATION ───────────────────────────────
 *
 * A config visibility predicate names ONE record field and has no path syntax,
 * so the flat per-family counts are what let each family heading gate on
 * `{ field: tableCount, gt: 0 }` and disappear when the family is empty. A
 * heading over an empty box says nothing, and `-001` is what keeps the gate possible.
 *
 * ─── REDACTION IS A CONDITION OF THE AUTHORISATION ──────────────────────────
 *
 * ADR-022 amendment A1 rules that a config-reflection endpoint leaking a secret
 * is not a defective implementation of an authorised surface but an
 * unauthorised one. `-002` asserts it against the SERIALIZED field specifically:
 * `appJson` is built from the redacted object, never scrubbed after it was turned into
 * text.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  configDeclarationsResponseSchema,
  configReflectionResponseSchema,
} from '@/domain/models/api/admin/config'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Reflection Admin' }

/**
 * A credential hardcoded into a connection literal — the exposure the `App`
 * redactor exists for, since `$env.X` references in this object are still
 * unresolved tokens and carry nothing.
 *
 * Distinctive enough to grep for in a whole serialized config without matching
 * anything the config legitimately contains.
 */
const LEAK_CANARY = 'LEAKCANARY-reflection-sk_live_4f5g6h'

/**
 * An app declaring three of the seven families and leaving four empty, so
 * "omits an empty family" and "lists every family" are distinguishable
 * outcomes rather than the same answer.
 */
const partnerApp = {
  name: 'reflection-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'clients',
      fields: [
        { name: 'email', type: 'single-line-text' },
        { name: 'company', type: 'single-line-text' },
      ],
    },
    { name: 'plans', fields: [{ name: 'title', type: 'single-line-text' }] },
  ],
  pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: 'Bonjour' }] }],
  buckets: [{ name: 'invoices' }],
  // `props.token` is one of the six credential-bearing connection props the
  // reflection redactor names, so this is the exposure the helper exists for
  // rather than a key it happens not to cover.
  connections: [{ name: 'billing', type: 'bearer', props: { token: LEAK_CANARY } }],
} as const

test.describe('US-ADMIN-CONFIG-REFLECTION: the declaration tree and the serialized configuration', () => {
  test(
    'ADMIN-CONFIG-REFLECTION-001: the record reports the serialized config and one flat count per family, zero for the families the config leaves empty',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring four families and leaving three empty
      await startServerWithSchema(partnerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the reflection record
      const response = await page.request.get('/api/admin/config/reflection')

      // THEN: 200 with a body that parses against the canonical contract
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(configReflectionResponseSchema)(await response.json())

      // AND: the declared families carry their real counts. These are what each
      // heading on the Schema page gates on, so a wrong count hides a populated
      // section or shows a heading over an empty box.
      expect(parsed.tableCount).toBe(2)
      expect(parsed.pageCount).toBe(1)
      expect(parsed.bucketCount).toBe(1)
      expect(parsed.connectionCount).toBe(1)

      // AND: the families this config leaves empty report ZERO rather than
      // being absent. A missing field coerces to the string "undefined" in the
      // gate, which matches nothing — so the heading would never render and
      // nothing would say why.
      expect(parsed.formCount).toBe(0)
      expect(parsed.automationCount).toBe(0)
      expect(parsed.agentCount).toBe(0)

      // AND: the total is the sum an operator would count by hand
      expect(parsed.declarationCount).toBe(5)

      // AND: the serialized config is real JSON naming the app — the block an
      // operator copies into a bug report
      expect(JSON.parse(parsed.appJson)).toMatchObject({ name: 'reflection-app' })
      // AND: it is INDENTED. A one-line dump is not readable, and readability is
      // the entire reason the field is published rather than left to the page.
      expect(parsed.appJson).toContain('\n')
    }
  )

  test(
    'ADMIN-CONFIG-REFLECTION-002: the serialized config is the redacted one — a hardcoded credential never appears in it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app with a credential hardcoded into a connection literal
      await startServerWithSchema(partnerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the reflection record
      const response = await page.request.get('/api/admin/config/reflection')
      const body = await response.text()
      const parsed = decodeOrThrow(configReflectionResponseSchema)(JSON.parse(body))

      // POSITIVE CONTROL: the config really did reach the serialization, and
      // the connection that HELD the credential is in it. Without this, "the
      // secret is absent" would pass just as well against an empty string.
      expect(parsed.appJson).toContain('billing')
      expect(parsed.appJson).toContain('bearer')

      // THEN: the credential itself is gone — from the serialized field, and
      // from the whole response body. A1 is explicit that masking in the UI is
      // not redaction: the payload is the boundary an operator's browser, any
      // intermediary proxy, and the error tracker all see.
      expect(parsed.appJson).not.toContain(LEAK_CANARY)
      expect(body).not.toContain(LEAK_CANARY)
    }
  )

  test(
    'ADMIN-CONFIG-REFLECTION-003: the family param returns that family declarations with their second level, and an unknown family is refused',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app whose tables carry two fields each
      await startServerWithSchema(partnerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the tables family
      const tables = decodeOrThrow(configDeclarationsResponseSchema)(
        await (await page.request.get('/api/admin/config/declarations?family=tables')).json()
      )

      // THEN: the declarations are the operator's own identifiers, in config order
      expect(tables.declarations.map((row) => row.label)).toEqual(['clients', 'plans'])
      expect(tables.total).toBe(2)

      // AND: the second level is present — the field names. Going one level
      // deeper than the family is what makes the tree a reflection rather than
      // a heading list: "does this instance have the `company` column yet?" is
      // a field-level question, and it is answerable here.
      expect(tables.declarations[0]?.detail).toContain('email')
      expect(tables.declarations[0]?.detail).toContain('company')

      // AND: only that family. A filter that silently returned everything is
      // the failure this distinguishes from a working one.
      expect(tables.declarations.every((row) => row.family === 'tables')).toBe(true)

      // WHEN: the admin reads a family this config leaves empty
      const forms = decodeOrThrow(configDeclarationsResponseSchema)(
        await (await page.request.get('/api/admin/config/declarations?family=forms')).json()
      )

      // THEN: an empty list, not the whole tree
      expect(forms.declarations).toEqual([])
      expect(forms.total).toBe(0)

      // WHEN: a page is asked for, whose label is its ROUTE and not its slug
      const pages = decodeOrThrow(configDeclarationsResponseSchema)(
        await (await page.request.get('/api/admin/config/declarations?family=pages')).json()
      )

      // THEN: the path, because a page is identified by what an operator types
      expect(pages.declarations.map((row) => row.label)).toEqual(['/'])

      // AND: a family outside the seven the tree walks is refused. Answering an
      // empty list would read to an operator as "this instance declares
      // nothing", which is the one wrong answer a typo must not produce.
      const bogus = await page.request.get('/api/admin/config/declarations?family=table')
      expect(bogus.status()).toBe(400)
    }
  )

  test(
    'ADMIN-CONFIG-REFLECTION-004: an anonymous caller receives 404 on both reads, never 401 or 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an auth-enabled app with nobody signed in
      await startServerWithSchema(partnerApp)

      // WHEN: an anonymous caller probes each address
      const record = await page.request.get('/api/admin/config/reflection')
      const rows = await page.request.get('/api/admin/config/declarations?family=tables')

      // THEN: 404 on BOTH. Guarding one and not the other is the likeliest way
      // this pair goes wrong, since they are registered separately — and the
      // rows endpoint is the one that carries an instance's table names.
      expect(record.status()).toBe(404)
      expect(rows.status()).toBe(404)
    }
  )

  test(
    'ADMIN-CONFIG-REFLECTION-REGRESSION: an operator walks their declaration tree family by family and copies the running config out',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('ADMIN-CONFIG-REFLECTION-001: the record carries the counts every heading gates on', async () => {
        await startServerWithSchema(partnerApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const parsed = decodeOrThrow(configReflectionResponseSchema)(
          await (await page.request.get('/api/admin/config/reflection')).json()
        )
        expect(parsed.tableCount).toBe(2)
        expect(parsed.formCount).toBe(0)
        expect(parsed.declarationCount).toBe(5)
      })

      await test.step('ADMIN-CONFIG-REFLECTION-002: the copyable config is the redacted one', async () => {
        const parsed = decodeOrThrow(configReflectionResponseSchema)(
          await (await page.request.get('/api/admin/config/reflection')).json()
        )
        expect(parsed.appJson).toContain('billing')
        expect(parsed.appJson).not.toContain(LEAK_CANARY)
      })

      await test.step('ADMIN-CONFIG-REFLECTION-003: each family returns its own declarations, and a typo is refused', async () => {
        const tables = decodeOrThrow(configDeclarationsResponseSchema)(
          await (await page.request.get('/api/admin/config/declarations?family=tables')).json()
        )
        expect(tables.declarations.map((row) => row.label)).toEqual(['clients', 'plans'])
        const buckets = decodeOrThrow(configDeclarationsResponseSchema)(
          await (await page.request.get('/api/admin/config/declarations?family=buckets')).json()
        )
        expect(buckets.declarations.map((row) => row.label)).toEqual(['invoices'])
        expect(
          (await page.request.get('/api/admin/config/declarations?family=table')).status()
        ).toBe(400)
      })

      // LAST, because it drops the session. Signing OUT is what makes the
      // caller anonymous: a second `startServerWithSchema` leaves the session intact.
      await test.step('ADMIN-CONFIG-REFLECTION-004: an anonymous caller gets 404 on both reads', async () => {
        await page.request.post('/api/auth/sign-out').catch(() => undefined)
        expect((await page.request.get('/api/admin/config/reflection')).status()).toBe(404)
        expect(
          (await page.request.get('/api/admin/config/declarations?family=tables')).status()
        ).toBe(404)
      })
    }
  )
})
