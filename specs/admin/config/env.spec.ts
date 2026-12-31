/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/env` and the `/_admin/env` env config viewer.
 *
 * Source story: docs/user-stories/as-business-admin/admin/config/env.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/env/env.ts
 *   - Reflected — src/domain/models/app/env/index.ts (`EnvVarSchema`)
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts (`config.env.queried`)
 *
 * ─── AUTHORISATION ──────────────────────────────────────────────────────────
 *
 * One of the two surfaces authorised by ADR-022 **amendment A1**, under the invariant *reading the
 * running configuration is observability; mutating it is authoring* — and under the same
 * exhaustive bound: no edit affordance, no write endpoint, no draft, no ledger, no history, no
 * diff, no preview. ENV-011 asserts that boundary.
 *
 * ─── SCOPE: DECLARED VARIABLES, NOT `process.env` ───────────────────────────
 *
 * This endpoint enumerates `app.env[]` — the variables the app DECLARES it
 * uses. It is not a dump of the process environment, which on a hosted
 * instance carries the database URL, the auth secret, the storage credentials
 * and the platform's own injected variables: an inventory both larger than the
 * app and none of the console's business. ENV-001 asserts the declared list is
 * complete AND that nothing outside it appears.
 *
 * ─── THE HELPER SPLIT ───────────────────────────────────────────────────────
 *
 * The sibling `/api/admin/config/schema` reflects the `App` object, in which
 * `$env.X` references are still UNRESOLVED tokens — so its exposure is a
 * hardcoded connection literal and its redactor must be `redactSecretsForApp`.
 * This endpoint is the mirror case: it is built FROM the resolved env lookup,
 * so resolved values are exactly what it must never emit, and
 * `redactSecretsForEnv` is the matching helper. Neither substitutes for the
 * other.
 *
 * ─── WHY THESE SPECS CANNOT BE SATISFIED BY MASKING LATE ────────────────────
 *
 * The strongest guarantee here is structural, not procedural: the response
 * shape has NO FIELD capable of carrying a resolved value (`masked` is typed
 * `z.literal('***').nullable()`, so the contract refuses a raw string). ENV-005
 * and ENV-012 assert the consequence at both boundaries — the JSON body and the
 * rendered HTML — because A1 is explicit that masking in the UI is not
 * redaction: "the payload is the boundary an operator's browser, proxy, and
 * error tracker all see."
 *
 * ─── THREE PROPERTIES THESE SPECS HOLD
 *
 * 1 — the status of a variable comes from the environment itself, not from `buildEnvLookup`, which
 * gives "unset" and "set to the empty string" the same `''`. A blank variable therefore reads as
 * blank, never as SET (ENV-004).
 *
 * 2 — a declared `default` is never emitted, whether the OS variable is set or not (ENV-006).
 *
 * 3 — identifiers survive the redaction: with `TIER=PROD` set, the declared key `PROD_API_BASE`
 * and every description mentioning PROD read exactly as the operator wrote them (ENV-008).
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { ENV_VALUE_MASK, envConfigResponseSchema } from '@/domain/models/api/admin/env'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Env Admin' }

/** Shaped like a payment key and built when the test runs, so that no file holds one. */
const keyShaped = (words: string): string => ['sk', 'live', words].join('_')

/**
 * Distinctive OS-environment values. Long and greppable so an absence assertion
 * is unambiguous, and so ENV-007 can prove the mask is not length-derived.
 */
const OS_VALUE = {
  stripe: `LEAKCANARY-OSENV-${keyShaped('NotARealKey')}`,
  /** Deliberately much longer than the others — the length-oracle probe. */
  longToken:
    'LEAKCANARY-OSENV-LONG-0123456789012345678901234567890123456789012345678901234567890123456789',
  /** Set, but to a value that will ALSO appear as a substring of a declared key. */
  tier: 'PROD',
} as const

/** A credential hardcoded as a schema default. */
const DEFAULT_SECRET = 'LEAKCANARY-DEFAULT-fallback-token-q7w8e9'

/**
 * An app declaring one variable per resolution outcome, plus the two trap
 * shapes. `required: false` on every unset variable so boot validation cannot
 * refuse the fixture for a reason unrelated to what is under test.
 */
const envApp = {
  name: 'env-viewer-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  env: [
    // Resolved from the OS environment.
    {
      key: 'STRIPE_API_KEY',
      description: 'Stripe secret key for the billing automation',
      required: true,
    },
    // The OS variable IS set, and the declared default is a credential: the default
    // must stay out of the payload all the same.
    {
      key: 'LEGACY_FALLBACK_TOKEN',
      description: 'Legacy upstream token, superseded by the OS value',
      required: false,
      default: DEFAULT_SECRET,
    },
    // Coasting on its declared default — the "silent staging fallback in
    // production" case the `source` field exists to expose.
    {
      key: 'UPSTREAM_TIMEOUT_MS',
      description: 'Upstream request timeout',
      required: false,
      default: '3000',
    },
    // Neither OS value nor default.
    {
      key: 'MISSING_WEBHOOK_URL',
      description: 'Optional outbound webhook target',
      required: false,
    },
    // Set in the OS environment, but to the EMPTY STRING, which is not a configured
    // value.
    { key: 'BLANK_ON_PURPOSE', description: 'Explicitly blanked', required: false },
    // Its resolved value (`PROD`) is a substring of the key declared below and of that
    // key's description.
    { key: 'TIER', description: 'Deployment tier label', required: false },
    // This key and its description must read exactly as declared, although they contain
    // that value.
    {
      key: 'PROD_API_BASE',
      description: 'Base URL of the PROD instance',
      required: false,
      default: 'https://api.example.com',
    },
    // The length-oracle probe.
    { key: 'LONG_SESSION_TOKEN', description: 'Long-form session token', required: false },
  ],
} as const

/** The OS environment the fixture server boots with. */
const osEnv = {
  STRIPE_API_KEY: OS_VALUE.stripe,
  LEGACY_FALLBACK_TOKEN: 'an-ordinary-non-secret-os-value',
  BLANK_ON_PURPOSE: '',
  TIER: OS_VALUE.tier,
  LONG_SESSION_TOKEN: OS_VALUE.longToken,
} as const

type Variable = {
  key: string
  description?: string
  required: boolean
  hasDefault: boolean
  /** DEC-083 — present only for a variable the author marked `secret: false`. */
  defaultValue?: string
  isSet: boolean
  source: string
  masked: string | null
}

/**
 * ─── DEC-083 FIXTURE: the three marker states ───────────────────────────────
 *
 * Separate from `envApp` on purpose. `ADMIN-CONFIG-ENV-001` asserts that app's
 * declaration ORDER as an exact list, so adding variables to it would break a
 * green spec for a reason unrelated to what is under test here.
 *
 * The declarations below cover every state the marker can be in, because the
 * contract is a three-way one and testing two of the three would leave the
 * interesting case — omission, which is what a config that never names the marker has —
 * uncovered.
 */

/** Marked `secret: false`. The ONE default that may be disclosed. */
const PUBLIC_DEFAULT = 'https://api.example.com/v2-public-default-probe'

/** Marked `secret: true` explicitly. */
const MARKED_SECRET_DEFAULT = `LEAKCANARY-MARKED-${keyShaped('NotARealKey')}`

/**
 * Marker OMITTED — the shape of a config that never names the marker, and the one that
 * proves the polarity: the marker defaults to secret, so the literal stays withheld.
 */
const UNMARKED_SECRET_DEFAULT = `LEAKCANARY-UNMARKED-${keyShaped('NotARealKey')}`

const markerApp = {
  name: 'env-marker-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  env: [
    {
      key: 'PUBLIC_API_BASE',
      description: 'Upstream base URL — not a credential',
      required: false,
      default: PUBLIC_DEFAULT,
      secret: false,
    },
    {
      key: 'MARKED_SECRET_KEY',
      description: 'Fallback credential, explicitly marked',
      required: false,
      default: MARKED_SECRET_DEFAULT,
      secret: true,
    },
    {
      key: 'UNMARKED_FALLBACK_KEY',
      description: 'Fallback credential, marker omitted',
      required: false,
      default: UNMARKED_SECRET_DEFAULT,
    },
    // `secret: false` with NO default: `defaultValue` must stay absent. A
    // projection that invented an empty string here would make "withheld" and
    // "no default declared" indistinguishable.
    {
      key: 'NO_DEFAULT_AT_ALL',
      description: 'Declared without a fallback',
      required: false,
      secret: false,
    },
  ],
} as const

/**
 * `-018`…`-020`: a required variable declared with `default: ''` and left unset.
 *
 * `SYNC_INTERVAL_MINUTES` is the control — a real default, which must still
 * report as one. `SYNC_API_TOKEN` is required and every spec sets it — the boot
 * check refuses a required variable left unset with no default — so the alert
 * has a required variable it must NOT name. `PENNYLANE_WEBHOOK_SECRET` boots
 * unset because its empty default satisfies that check. Nothing in the config references any of
 * them, so every row is "Unused".
 */
const requiredUnsetApp = {
  name: 'env-required-unset-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  env: [
    {
      key: 'PENNYLANE_WEBHOOK_SECRET',
      description: 'Signs the accounting webhook',
      required: true,
      default: '',
    },
    { key: 'SYNC_API_TOKEN', description: 'Accounting sync credential', required: true },
    {
      key: 'SYNC_INTERVAL_MINUTES',
      description: 'How often the ledger syncs',
      required: false,
      default: '15',
      secret: false,
    },
    { key: 'OPTIONAL_REPORT_EMAIL', description: 'Where the weekly report goes', required: false },
  ],
} as const

/**
 * The declared variables on `/_admin/env` are one table, named for what it
 * holds, in the console's language: exactly « Declared environment variables »,
 * or « Variables d’environnement déclarées » on a French console. A row is found
 * by its Variable cell, matched exactly, and a fact by the cell of its column:
 * `key`, `usedBy`, `required`, `isSet`, `source`.
 */
const envTable = (page: Page) =>
  page.getByRole('table', {
    name: /^(?:Declared environment variables|Variables d’environnement déclarées)$/,
  })

const envRow = (page: Page, key: string) =>
  envTable(page)
    .getByRole('row')
    .filter({ has: page.locator('td[data-field="key"]').getByText(key, { exact: true }) })

/**
 * The kind and printed noun of each place the environment read names for a
 * variable, read as the signed-in page's own request (so in its language).
 */
const readPlaceNouns = async (page: Page) => {
  const response = await page.request.get('/api/admin/env')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly variables: ReadonlyArray<{
      readonly key: string
      readonly usedByPlaces?: ReadonlyArray<{ readonly kind: string; readonly noun?: string }>
    }>
  }
  return (key: string) =>
    (body.variables.find((variable) => variable.key === key)?.usedByPlaces ?? []).map(
      ({ kind, noun }) => ({ kind, noun })
    )
}

const envCell = (page: Page, key: string, field: string) =>
  envRow(page, key).locator(`td[data-field="${field}"]`)

const byKey = (variables: readonly Variable[], key: string): Variable => {
  const found = variables.find((v) => v.key === key)
  expect(found, `expected a status row for ${key}`).toBeDefined()
  return found!
}

test.describe('US-ADMIN-CONFIG-ENV: read which declared environment variables this instance resolved', () => {
  test(
    'ADMIN-CONFIG-ENV-001: admin receives 200 listing every declared variable in declaration order, and nothing else',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring eight variables, booted with a partial OS env
      await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the env viewer endpoint
      const response = await page.request.get('/api/admin/env')

      // THEN: 200 with a body that parses against the canonical contract
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(envConfigResponseSchema)(await response.json())

      // AND: the list is exactly the DECLARED set, in DECLARATION order. Order
      // is asserted rather than membership because the operator's grouping in
      // `app.ts` is itself information — an alphabetical re-sort would destroy
      // it for no gain.
      expect(parsed.variables.map((v) => v.key)).toEqual([
        'STRIPE_API_KEY',
        'LEGACY_FALLBACK_TOKEN',
        'UPSTREAM_TIMEOUT_MS',
        'MISSING_WEBHOOK_URL',
        'BLANK_ON_PURPOSE',
        'TIER',
        'PROD_API_BASE',
        'LONG_SESSION_TOKEN',
      ])

      // AND: this is NOT a `process.env` dump. `DATABASE_URL` is guaranteed
      // present in the server's environment and absent from `app.env[]`, so it
      // is the sharpest available probe of the scope boundary.
      expect(parsed.variables.map((v) => v.key)).not.toContain('DATABASE_URL')

      // AND: the declaration metadata is reflected, with `required` resolved to
      // its documented default of true so consumers never branch on undefined.
      const stripe = byKey(parsed.variables, 'STRIPE_API_KEY')
      expect(stripe.description).toBe('Stripe secret key for the billing automation')
      expect(stripe.required).toBe(true)
      expect(stripe.hasDefault).toBe(false)
      expect(byKey(parsed.variables, 'UPSTREAM_TIMEOUT_MS').hasDefault).toBe(true)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-002: unauthenticated caller receives 404 (not 401/403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut }) => {
      // GIVEN: a running instance and a fully signed-out page context
      await startServerWithSchema(envApp, { env: osEnv })
      await signOut()

      // WHEN: an anonymous caller probes the endpoint
      const response = await page.request.get('/api/admin/env')

      // THEN: 404 — a 401 would confirm that this instance publishes an
      // inventory of which credentials it expects, which is a useful map to
      // anyone deciding whether to keep attacking.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-003: member role receives 404 (not 403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: an authenticated user holding the default non-admin role
      await startServerWithSchema(envApp, { env: osEnv })
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })

      // WHEN: the member reads the endpoint
      const response = await page.request.get('/api/admin/env')

      // THEN: 404 per anti-enumeration
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-004: isSet and source distinguish all three rungs, and an empty OS value reports unset',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: one variable per resolution outcome, including one set to ''
      await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the env viewer endpoint
      const response = await page.request.get('/api/admin/env')
      expect(response.status()).toBe(200)
      const { variables } = decodeOrThrow(envConfigResponseSchema)(await response.json())

      // THEN: an OS-supplied value reports the `environment` rung
      const stripe = byKey(variables, 'STRIPE_API_KEY')
      expect(stripe.isSet).toBe(true)
      expect(stripe.source).toBe('environment')

      // AND: a variable falling back to its declared default says so. This is
      // the row that earns the endpoint — `isSet: true` alone cannot tell a
      // staging fallback silently running in production apart from a value
      // deliberately configured on this box.
      const timeout = byKey(variables, 'UPSTREAM_TIMEOUT_MS')
      expect(timeout.isSet).toBe(true)
      expect(timeout.source).toBe('default')

      // AND: a variable with neither reports `unset` and masks nothing
      const missing = byKey(variables, 'MISSING_WEBHOOK_URL')
      expect(missing.isSet).toBe(false)
      expect(missing.source).toBe('unset')
      expect(missing.masked).toBeNull()

      // AND: `BLANK_ON_PURPOSE` is present in the OS environment but empty.
      // `buildEnvLookup` collapses unset and empty to the same `''`, so the status
      // comes from `processEnv[key]` directly.
      const blank = byKey(variables, 'BLANK_ON_PURPOSE')
      expect(blank.isSet).toBe(false)
      expect(blank.source).toBe('unset')
      expect(blank.masked).toBeNull()
    }
  )

  test(
    'ADMIN-CONFIG-ENV-005: no resolved value appears anywhere in the response body',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: variables whose OS values are distinctive, greppable literals
      await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the env viewer endpoint
      const response = await page.request.get('/api/admin/env')
      expect(response.status()).toBe(200)
      const raw = await response.text()

      // THEN — POSITIVE CONTROL: the variables really are in the payload, so
      // the absence assertions below cannot be satisfied by a 404 or an empty
      // list.
      expect(raw).toContain('STRIPE_API_KEY')
      expect(raw).toContain('LONG_SESSION_TOKEN')
      expect(raw).toContain(ENV_VALUE_MASK)

      // AND: not one resolved value crosses the boundary.
      expect(raw).not.toContain(OS_VALUE.stripe)
      expect(raw).not.toContain(OS_VALUE.longToken)

      // AND: the set variables report the mask rather than omitting the field —
      // "a value is configured" is itself the operator's answer.
      const { variables } = decodeOrThrow(envConfigResponseSchema)(JSON.parse(raw))
      expect(byKey(variables, 'STRIPE_API_KEY').masked).toBe(ENV_VALUE_MASK)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-006: a secret declared as a default is absent even when the OS variable IS set',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: `LEGACY_FALLBACK_TOKEN` declares a credential as its `default`
      // AND is also set in the OS environment to an ordinary value.
      await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the env viewer endpoint
      const response = await page.request.get('/api/admin/env')
      expect(response.status()).toBe(200)
      const raw = await response.text()

      // THEN — POSITIVE CONTROL: the variable is present and reports that a
      // default exists, which is the diagnostic `hasDefault` preserves.
      const { variables } = decodeOrThrow(envConfigResponseSchema)(JSON.parse(raw))
      const legacy = byKey(variables, 'LEGACY_FALLBACK_TOKEN')
      expect(legacy.hasDefault).toBe(true)
      expect(legacy.source).toBe('environment')

      // AND: the default stays out although the OS variable is SET, the common
      // production posture. The contract holds this structurally, by never emitting a
      // declared default as a value; this asserts the consequence rather than the
      // mechanism.
      expect(raw).not.toContain(DEFAULT_SECRET)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-007: the mask is a fixed constant regardless of the value length',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two set variables whose OS values differ greatly in length
      await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the env viewer endpoint
      const response = await page.request.get('/api/admin/env')
      expect(response.status()).toBe(200)
      const { variables } = decodeOrThrow(envConfigResponseSchema)(await response.json())

      // THEN: both report the identical fixed mask. A length-preserving mask
      // (`'*'.repeat(value.length)`) would be a length oracle — across a
      // handful of keys, enough to fingerprint which credential format a
      // provider issues, which is a meaningful hint to anyone who has reached
      // this page and should not have.
      const short = byKey(variables, 'STRIPE_API_KEY')
      const long = byKey(variables, 'LONG_SESSION_TOKEN')
      expect(long.masked).toBe(short.masked)
      expect(short.masked).toBe(ENV_VALUE_MASK)
      expect(OS_VALUE.longToken.length).toBeGreaterThan(OS_VALUE.stripe.length)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-008: masking does not corrupt config-declared keys or descriptions',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: `TIER` resolves to `PROD`, which is a substring of the declared
      // key `PROD_API_BASE` and of that key's description.
      await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the env viewer endpoint
      const response = await page.request.get('/api/admin/env')
      expect(response.status()).toBe(200)
      const { variables } = decodeOrThrow(envConfigResponseSchema)(await response.json())

      // THEN: the key and the description read exactly as declared. Keys and
      // descriptions are config-declared IDENTIFIERS, authored by the operator, and are
      // never values.
      const prod = byKey(variables, 'PROD_API_BASE')
      expect(prod.key).toBe('PROD_API_BASE')
      expect(prod.description).toBe('Base URL of the PROD instance')

      // AND: the variable whose value caused the hazard is itself still listed
      // and still masked.
      const tier = byKey(variables, 'TIER')
      expect(tier.key).toBe('TIER')
      expect(tier.masked).toBe(ENV_VALUE_MASK)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-009: an app declaring no env block returns an empty list with 200',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app with no `env` block at all
      await startServerWithSchema(
        { name: 'no-env-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the env viewer endpoint
      const response = await page.request.get('/api/admin/env')

      // THEN: 200 with an empty array. "This app declares no variables" is an
      // answer, and it is a different answer from "this endpoint could not tell
      // you" — a 404 or a null here would collapse the two and send an operator
      // hunting for a broken endpoint instead of reading their own config.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(envConfigResponseSchema)(await response.json())
      expect(parsed.variables).toEqual([])
    }
  )

  test(
    'ADMIN-CONFIG-ENV-010: /_admin/env renders one row per declared variable with its status and source',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin signed into the console
      await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the env viewer
      await page.goto('/_admin/env')

      // THEN: the page renders inside the shell under its own heading
      await expect(page.getByRole('heading', { name: 'Environment', level: 1 })).toBeVisible()

      // AND: the declared variables are one table, one row per variable
      await expect(envTable(page)).toBeVisible()
      for (const { key } of envApp.env) {
        await expect(envRow(page, key)).toHaveCount(1)
      }

      // AND: the rows carry the two facts the operator came for — set/unset,
      // and which rung supplied it — each in its own column. A table listing
      // only key names would pass a weaker assertion while answering neither.
      await expect(envCell(page, 'STRIPE_API_KEY', 'isSet')).toHaveText('Set')
      await expect(envCell(page, 'STRIPE_API_KEY', 'source')).toHaveText('From the environment')
      await expect(envCell(page, 'UPSTREAM_TIMEOUT_MS', 'isSet')).toHaveText('Set')
      await expect(envCell(page, 'UPSTREAM_TIMEOUT_MS', 'source')).toHaveText(
        'From the declared default'
      )
      await expect(envCell(page, 'MISSING_WEBHOOK_URL', 'isSet')).toHaveText('Not set')
      await expect(envCell(page, 'MISSING_WEBHOOK_URL', 'source')).toHaveText('—')

      // WHEN: the admin types part of a key into the search box above the table
      await page.getByRole('searchbox', { name: 'Search variables' }).fill('UPSTREAM')

      // THEN: only the matching row stays, and clearing the box brings them back
      await expect(envRow(page, 'UPSTREAM_TIMEOUT_MS')).toHaveCount(1)
      await expect(envRow(page, 'STRIPE_API_KEY')).toHaveCount(0)
      await page.getByRole('searchbox', { name: 'Search variables' }).fill('')
      await expect(envRow(page, 'STRIPE_API_KEY')).toHaveCount(1)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-011: /_admin/env presents the variables as read-only, offering only read affordances',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin signed into the console
      await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the env viewer
      await page.goto('/_admin/env')

      // THEN — WHAT THE PAGE CONTAINS. It states where variables are actually
      // configured (the deployment environment, not this console), so an
      // operator who came here to fix one knows where to go.
      const provenance = page.getByTestId('config-env-provenance')
      await expect(provenance).toBeVisible()
      await expect(provenance).toContainText(/environment/i)

      // AND: the status table is rendered for reading.
      await expect(envTable(page)).toBeVisible()
      await expect(envRow(page, 'STRIPE_API_KEY')).toHaveCount(1)

      // AND — THE A1 BOUNDARY. Authorised only while the surface has no edit
      // affordance and no write endpoint. The assertions above guard these
      // three from passing vacuously: a page that failed to render also has no
      // textbox, and would already have failed.
      await expect(page.getByRole('textbox')).toHaveCount(0)
      await expect(page.locator('form')).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: /save|set|apply|edit|update|reveal/i })
      ).toHaveCount(0)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-012: no resolved value appears in the rendered HTML of /_admin/env',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin signed into the console
      await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the env viewer
      await page.goto('/_admin/env')
      await expect(envRow(page, 'LONG_SESSION_TOKEN')).toHaveCount(1)

      // THEN — POSITIVE CONTROL: the table really rendered on this page.
      const html = await page.content()
      expect(html).toContain('STRIPE_API_KEY')
      expect(html).toContain('LONG_SESSION_TOKEN')

      // AND: no value reaches the DOM. Asserted on the HTML rather than on what
      // is visible, because A1 rules that masking in the UI is not redaction —
      // a page that shipped the value and hid it behind a CSS blur would pass a
      // visual check and fail this one, correctly.
      expect(html).not.toContain(OS_VALUE.stripe)
      expect(html).not.toContain(OS_VALUE.longToken)
      expect(html).not.toContain(DEFAULT_SECRET)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-013: each successful call emits a config.env.queried audit entry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: a dedicated operator so the actorId filter is unambiguous
      await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
      const opAuth = await signUp({
        email: 'env-op@example.com',
        password: 'OperatorPass123!',
        name: 'Env Operator',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: the operator reads the env viewer endpoint
      await signIn({ email: 'env-op@example.com', password: 'OperatorPass123!' })
      expect((await page.request.get('/api/admin/env')).status()).toBe(200)

      // THEN: the read is attributable. An inventory of which credentials this
      // instance expects is worth knowing who requested, and when.
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=config.env.queried`
      )
      expect(auditResponse.status()).toBe(200)
      const auditBody = (await auditResponse.json()) as {
        items: Array<{
          action: string
          actor: { id: string | null; type: string; role: string }
          resource: { type: string }
          severity: string
          result: string
        }>
      }
      const emit = auditBody.items.find((e) => e.action === 'config.env.queried')
      expect(emit).toBeDefined()
      expect(emit!.actor.id).toBe(opAuth.user.id)
      expect(emit!.actor.type).toBe('user')
      expect(emit!.actor.role).toBe('operator')
      expect(emit!.resource.type).toBe('config')
      expect(emit!.severity).toBe('info')
      expect(emit!.result).toBe('success')
    }
  )

  test(
    'ADMIN-CONFIG-ENV-REGRESSION: an admin diagnoses which declared variables are set, and from where, without seeing a value',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      adminSetRole,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(90_000)

      // Coverage map — every @spec in this file is exercised below:
      //   -001 declared list, in order, scoped to app.env[] → "endpoint enumerates" step
      //   -002 unauthenticated 404                          → "anti-enumeration" step
      //   -003 member 404                                   → "anti-enumeration" step
      //   -004 three rungs + empty-string reports unset     → "three rungs" step
      //   -005 no resolved value in the body                → "no value crosses" step
      //   -006 default secret absent when OS var IS set     → "no value crosses" step
      //   -007 fixed-width mask, not a length oracle        → "no value crosses" step
      //   -008 identifiers survive the scrub                → "identifiers intact" step
      //   -009 empty env block → [] with 200                → final step (reboots, so it runs last)
      //   -010 page rows carry status + source              → "page renders" step
      //   -011 page is read-only                            → "page is read-only" step
      //   -012 no value in the rendered HTML                → "page is read-only" step
      //   -013 config.env.queried audit emit                → split into -REGRESSION-2 (the
      //        reboot in the -009 step discards the audit rows an emit assertion needs)

      await test.step('GIVEN: an app declaring one variable per resolution outcome', async () => {
        await startServerWithSchema(envApp, { adminBootstrap: ADMIN, env: osEnv })
        const opAuth = await signUp({
          email: 'regression-env-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Env Operator',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(opAuth.user.id, 'operator')
      })

      await test.step('ADMIN-CONFIG-ENV-002 + ADMIN-CONFIG-ENV-003: the surface is invisible to anonymous callers and to members alike', async () => {
        await page.request.post('/api/auth/sign-out').catch(() => undefined)
        expect((await page.request.get('/api/admin/env')).status()).toBe(404)

        // A signed-in member is the sharper half: anonymity could be refused by
        // a generic auth gate, but a member holds a valid session and is still
        // told the route does not exist.
        await createAuthenticatedMember({
          email: 'regression-env-member@example.com',
          password: 'MemberPass123!',
          name: 'Regression Env Member',
        })
        expect((await page.request.get('/api/admin/env')).status()).toBe(404)
      })

      await test.step('ADMIN-CONFIG-ENV-001: the endpoint enumerates the declared set, and only that', async () => {
        await signIn({ email: 'regression-env-op@example.com', password: 'OperatorPass123!' })
        const response = await page.request.get('/api/admin/env')
        expect(response.status()).toBe(200)
        const parsed = decodeOrThrow(envConfigResponseSchema)(await response.json())
        expect(parsed.variables.map((v) => v.key)).toEqual([
          'STRIPE_API_KEY',
          'LEGACY_FALLBACK_TOKEN',
          'UPSTREAM_TIMEOUT_MS',
          'MISSING_WEBHOOK_URL',
          'BLANK_ON_PURPOSE',
          'TIER',
          'PROD_API_BASE',
          'LONG_SESSION_TOKEN',
        ])
        expect(parsed.variables.map((v) => v.key)).not.toContain('DATABASE_URL')
      })

      await test.step('ADMIN-CONFIG-ENV-004: the three rungs are distinguishable, and a blank value is unset', async () => {
        const { variables } = decodeOrThrow(envConfigResponseSchema)(
          await (await page.request.get('/api/admin/env')).json()
        )
        expect(byKey(variables, 'STRIPE_API_KEY').source).toBe('environment')
        expect(byKey(variables, 'UPSTREAM_TIMEOUT_MS').source).toBe('default')
        expect(byKey(variables, 'MISSING_WEBHOOK_URL').source).toBe('unset')
        expect(byKey(variables, 'BLANK_ON_PURPOSE').isSet).toBe(false)
      })

      await test.step('ADMIN-CONFIG-ENV-005 + ADMIN-CONFIG-ENV-006 + ADMIN-CONFIG-ENV-007: no value crosses the boundary, and the mask is fixed-width', async () => {
        const raw = await (await page.request.get('/api/admin/env')).text()
        expect(raw).toContain('STRIPE_API_KEY')
        expect(raw).toContain(ENV_VALUE_MASK)

        expect(raw).not.toContain(OS_VALUE.stripe)
        expect(raw).not.toContain(OS_VALUE.longToken)
        expect(raw).not.toContain(DEFAULT_SECRET)

        const { variables } = decodeOrThrow(envConfigResponseSchema)(JSON.parse(raw))
        expect(byKey(variables, 'LONG_SESSION_TOKEN').masked).toBe(
          byKey(variables, 'STRIPE_API_KEY').masked
        )
      })

      await test.step('ADMIN-CONFIG-ENV-008: config-declared identifiers survive the scrub intact', async () => {
        const { variables } = decodeOrThrow(envConfigResponseSchema)(
          await (await page.request.get('/api/admin/env')).json()
        )
        const prod = byKey(variables, 'PROD_API_BASE')
        expect(prod.key).toBe('PROD_API_BASE')
        expect(prod.description).toBe('Base URL of the PROD instance')
      })

      await test.step('ADMIN-CONFIG-ENV-010: the page renders one row per variable with status and source', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/env')

        await expect(envTable(page)).toBeVisible()
        await expect(envCell(page, 'STRIPE_API_KEY', 'isSet')).toHaveText('Set')
        await expect(envCell(page, 'STRIPE_API_KEY', 'source')).toHaveText('From the environment')
        await expect(envCell(page, 'UPSTREAM_TIMEOUT_MS', 'source')).toHaveText(
          'From the declared default'
        )
        await expect(envCell(page, 'MISSING_WEBHOOK_URL', 'isSet')).toHaveText('Not set')

        const search = page.getByRole('searchbox', { name: 'Search variables' })
        await search.fill('UPSTREAM')
        await expect(envRow(page, 'STRIPE_API_KEY')).toHaveCount(0)
        await expect(envRow(page, 'UPSTREAM_TIMEOUT_MS')).toHaveCount(1)
        await search.fill('')
        await expect(envRow(page, 'STRIPE_API_KEY')).toHaveCount(1)
      })

      await test.step('ADMIN-CONFIG-ENV-011 + ADMIN-CONFIG-ENV-012: the page is read-only and leaks no value into the DOM', async () => {
        await expect(page.getByTestId('config-env-provenance')).toBeVisible()
        await expect(page.getByRole('textbox')).toHaveCount(0)
        await expect(page.locator('form')).toHaveCount(0)

        const html = await page.content()
        expect(html).toContain('STRIPE_API_KEY')
        expect(html).not.toContain(OS_VALUE.stripe)
        expect(html).not.toContain(OS_VALUE.longToken)
        expect(html).not.toContain(DEFAULT_SECRET)
      })

      await test.step('ADMIN-CONFIG-ENV-009: an app declaring no env block answers with an empty list, not a 404', async () => {
        // Deliberately LAST. It needs a different app, so it reboots the server
        // and discards the session and audit rows every step above depends on —
        // running it earlier would break them for a reason unrelated to what
        // they assert.
        await startServerWithSchema(
          { name: 'no-env-regression-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        const response = await page.request.get('/api/admin/env')
        expect(response.status()).toBe(200)
        expect(decodeOrThrow(envConfigResponseSchema)(await response.json()).variables).toEqual([])
      })

      // ── Story: ADMIN-CONFIG-ENV-REGRESSION-2 ──
      {
        let { operatorId } =
          await test.step('ADMIN-CONFIG-ENV-REGRESSION-2: the env read is attributable to the operator who made it', async () => {
            const operatorId = ''
            return { operatorId }
          })

        await test.step('GIVEN: an operator promoted on an app declaring env variables', async () => {
          await startServerWithSchema(envApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
            env: osEnv,
          })
          const opAuth = await signUp({
            email: 'regression2-env-op@example.com',
            password: 'OperatorPass123!',
            name: 'Regression2 Env Operator',
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await adminSetRole(opAuth.user.id, 'operator')
          operatorId = opAuth.user.id
        })

        await test.step('ADMIN-CONFIG-ENV-013: the read is attributable in the audit log', async () => {
          await signIn({ email: 'regression2-env-op@example.com', password: 'OperatorPass123!' })
          expect((await page.request.get('/api/admin/env')).status()).toBe(200)

          const auditResponse = await page.request.get(
            `/api/admin/audit-log?actorId=${encodeURIComponent(operatorId)}&action=config.env.queried`
          )
          expect(auditResponse.status()).toBe(200)
          const auditBody = (await auditResponse.json()) as {
            items: Array<{
              action: string
              actor: { id: string | null; role: string }
              resource: { type: string }
              severity: string
              result: string
            }>
          }
          const emit = auditBody.items.find(
            (e) => e.action === 'config.env.queried' && e.actor.id === operatorId
          )
          expect(emit).toBeDefined()
          expect(emit!.actor.role).toBe('operator')
          expect(emit!.resource.type).toBe('config')
          expect(emit!.severity).toBe('info')
          expect(emit!.result).toBe('success')
        })
      }

      // ── Story: ADMIN-CONFIG-ENV-REGRESSION-3 ──
      {
        await test.step('ADMIN-CONFIG-ENV-REGRESSION-3: an admin reads env status across all three marker states, disclosing only what the author released', async () => {
          await startServerWithSchema(markerApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-CONFIG-ENV-014: the marked-public default is disclosed and the unmarked one is not', async () => {
          const response = await page.request.get('/api/admin/env')
          expect(response.status()).toBe(200)
          const parsed = decodeOrThrow(envConfigResponseSchema)(await response.json())

          expect(byKey(parsed.variables, 'PUBLIC_API_BASE').defaultValue).toBe(PUBLIC_DEFAULT)
          expect(byKey(parsed.variables, 'UNMARKED_FALLBACK_KEY').defaultValue).toBeUndefined()
          expect(byKey(parsed.variables, 'NO_DEFAULT_AT_ALL').defaultValue).toBeUndefined()
          expect(await response.text()).not.toContain(UNMARKED_SECRET_DEFAULT)
        })

        await test.step('ADMIN-CONFIG-ENV-015: explicit `secret: true` behaves identically to omission', async () => {
          const response = await page.request.get('/api/admin/env')
          const parsed = decodeOrThrow(envConfigResponseSchema)(await response.json())

          expect(byKey(parsed.variables, 'MARKED_SECRET_KEY').defaultValue).toBeUndefined()
          expect(byKey(parsed.variables, 'UNMARKED_FALLBACK_KEY').defaultValue).toBeUndefined()

          // `hasDefault` stays truthful for every variable, disclosed or not —
          // the diagnostic that must keep working for the credentials, which are
          // the majority. A projection that folded the two fields into one would
          // pass the disclosure assertions and silently lose this.
          for (const key of ['PUBLIC_API_BASE', 'MARKED_SECRET_KEY', 'UNMARKED_FALLBACK_KEY']) {
            expect(byKey(parsed.variables, key).hasDefault, `${key}.hasDefault`).toBe(true)
          }
          expect(byKey(parsed.variables, 'NO_DEFAULT_AT_ALL').hasDefault).toBe(false)
        })

        await test.step('the rendered page names where each default comes from, and shows no default value', async () => {
          await page.goto('/_admin/env')
          await expect(envCell(page, 'PUBLIC_API_BASE', 'source')).toHaveText(
            'From the declared default'
          )
          await expect(envTable(page)).not.toContainText(PUBLIC_DEFAULT)
          const html = await page.content()
          expect(html).not.toContain(MARKED_SECRET_DEFAULT)
          expect(html).not.toContain(UNMARKED_SECRET_DEFAULT)
        })
      }

      // ── Story: ADMIN-CONFIG-ENV-REGRESSION-4 ──
      {
        await test.step('ADMIN-CONFIG-ENV-REGRESSION-4: the console and the boot check agree that an omitted required flag means required — ADMIN-CONFIG-ENV-016: the console shows the unflagged variable as required, and boot refuses it unset', async () => {
          await startServerWithSchema(unflaggedApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
            env: { CRM_SYNC_PASSWORD: 'LEAKCANARY-crm-sync-7f3a' },
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const parsed = decodeOrThrow(envConfigResponseSchema)(
            await (await page.request.get('/api/admin/env')).json()
          )
          expect(byKey(parsed.variables, 'CRM_SYNC_PASSWORD').required).toBe(true)
          expect(byKey(parsed.variables, 'CRM_SANDBOX_URL').required).toBe(false)

          await expect(
            startServerWithSchema(unflaggedApp, { adminBootstrap: ADMIN })
          ).rejects.toThrow(/Required environment variable is not set: CRM_SYNC_PASSWORD/)
        })
      }

      // ── Story: each variable says where the configuration uses it ──
      await test.step('ADMIN-CONFIG-ENV-017: usedBy names every referencing place, and an unused variable reads empty', async () => {
        // placesApp is usageApp plus CARRIER_URL's automation, so one boot
        // serves -017, -023 and the places in words (-025, -026)
        await startServerWithSchema(placesApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const body = (await (await page.request.get('/api/admin/env')).json()) as {
          readonly variables: ReadonlyArray<{ readonly key: string; readonly usedBy?: unknown }>
        }
        const usedBy = (key: string) => body.variables.find((v) => v.key === key)?.usedBy
        expect(usedBy('CRM_CLIENT_SECRET')).toEqual(["Connection 'crm' props.clientSecret"])
        expect(usedBy('BILLING_TOKEN')).toHaveLength(2)
        expect(usedBy('LEGACY_EXPORT_KEY')).toEqual([])
      })

      await test.step('ADMIN-CONFIG-ENV-023: the Used by cell counts its places by kind in plain nouns, and pressing it shows them', async () => {
        await page.goto('/_admin/env')
        const cell = (key: string) => envRow(page, key).locator('td[data-field="usedByPlaces"]')
        await expect(cell('BILLING_TOKEN')).toHaveText('2 webhooks')
        await expect(cell('CRM_CLIENT_SECRET')).toHaveText('1 connection')
        await expect(cell('LEGACY_EXPORT_KEY')).toHaveText('—')
        await cell('BILLING_TOKEN')
          .getByRole('button', { name: /2 webhooks/ })
          .click()
        await expect(page.getByText(/Billing bearer/)).toBeVisible()
        await expect(page.getByText(/Ledger mirror/)).toBeVisible()
      })

      await test.step('ADMIN-CONFIG-ENV-025: the read carries each place in words beside usedBy, and the count lists them', async () => {
        const body = (await (await page.request.get('/api/admin/env')).json()) as {
          readonly variables: ReadonlyArray<{
            readonly key: string
            readonly usedByPlaces?: unknown
          }>
        }
        const places = (key: string) => body.variables.find((v) => v.key === key)?.usedByPlaces
        expect(places('CARRIER_URL')).toEqual([
          {
            kind: 'action',
            noun: 'actions',
            words: 'New order — tell the carrier → action Only with an address, Condition field',
          },
          {
            kind: 'action',
            noun: 'actions',
            words: 'New order — tell the carrier → action Send dispatch, URL',
          },
        ])
        expect(places('BILLING_TOKEN')).toEqual([
          {
            kind: 'webhook',
            noun: 'webhooks',
            words: 'Orders → webhook Billing bearer, Auth token',
          },
          {
            kind: 'webhook',
            noun: 'webhooks',
            words: 'Orders → webhook Ledger mirror, Auth token',
          },
        ])
        expect(places('CRM_CLIENT_SECRET')).toEqual([
          { kind: 'connection', noun: 'connection', words: 'CRM → Client secret' },
        ])
        expect(places('LEGACY_EXPORT_KEY')).toEqual([])
        await page.goto('/_admin/env')
        const trigger = envRow(page, 'CARRIER_URL')
          .locator('td[data-field="usedByPlaces"]')
          .getByRole('button', { name: /2 actions/ })
        await trigger.click()
        const box = await controlledBy(page, trigger)
        await expect(box.getByRole('listitem')).toHaveText([
          'New order — tell the carrier → action Only with an address, Condition field',
          'New order — tell the carrier → action Send dispatch, URL',
        ])
        await expect(box).not.toContainText(/'|props\.|\[\d+\]/)
      })

      await test.step('ADMIN-CONFIG-ENV-026: the count is a 24px disclosure on a 36px row, its places wrapping inside a box on screen', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/_admin/env')
        const row = envRow(page, 'CARRIER_URL')
        const trigger = row
          .locator('td[data-field="usedByPlaces"]')
          .getByRole('button', { name: /2 actions/ })
        await expect(trigger).toBeVisible()
        expect(Math.round((await trigger.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(24)
        expect(Math.round((await row.boundingBox())?.height ?? 0)).toBe(36)
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        const box = await controlledBy(page, trigger)
        await trigger.click()
        await expect(trigger).toHaveAttribute('aria-expanded', 'true')
        await expect(box).toBeVisible()
        const spill = await box.evaluate((el) => {
          const edge = el.getBoundingClientRect()
          return {
            scrolls: el.scrollWidth - el.clientWidth,
            past: Array.from(el.querySelectorAll('li'))
              .map((item) => Math.round(item.getBoundingClientRect().right - edge.right))
              .filter((overshoot) => overshoot > 0),
            offScreen: Math.round(edge.right - window.innerWidth),
          }
        })
        expect(spill.scrolls).toBeLessThanOrEqual(0)
        expect(spill.past).toEqual([])
        expect(spill.offScreen).toBeLessThanOrEqual(0)
        await page.keyboard.press('Escape')
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await expect(box).toBeHidden()
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      // ── Story: a required variable left unset is named, and only it ──
      await test.step('ADMIN-CONFIG-ENV-018 + ADMIN-CONFIG-ENV-019: an empty default is no default, and no hint opens on a separator', async () => {
        await startServerWithSchema(requiredUnsetApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
          env: { SYNC_API_TOKEN: 'set-so-the-boot-check-passes' },
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const parsed = decodeOrThrow(envConfigResponseSchema)(
          await (await page.request.get('/api/admin/env')).json()
        )
        const empty = parsed.variables.find((v) => v.key === 'PENNYLANE_WEBHOOK_SECRET')
        expect(empty?.hasDefault).toBe(false)
        expect(empty?.defaultState).toBe('none')
        await page.goto('/_admin/env')
        await expect(envCell(page, 'PENNYLANE_WEBHOOK_SECRET', 'source')).toHaveText('—')
        await expect(envCell(page, 'SYNC_INTERVAL_MINUTES', 'source')).toHaveText(
          'From the declared default'
        )
        for (const text of await envRow(page, 'PENNYLANE_WEBHOOK_SECRET')
          .locator('td[data-field]')
          .allInnerTexts()) {
          expect(text.trim()).not.toMatch(/^[·•|]/)
        }
      })

      await test.step('ADMIN-CONFIG-ENV-020: the required variable left unset is named in one alert above the table', async () => {
        const alert = page.getByTestId('config-env-required-unset')
        await expect(alert).toHaveCount(1)
        await expect(alert).toHaveAttribute('role', 'alert')
        await expect(alert).toContainText('PENNYLANE_WEBHOOK_SECRET is required and not set')
        await expect(alert).not.toContainText('SYNC_API_TOKEN')
      })

      await test.step('ADMIN-CONFIG-ENV-021: the Status select narrows to the set or the unset variables, and its empty choice restores', async () => {
        await expect(envRows(page)).toHaveCount(4)
        await expect(page.getByRole('combobox', { name: 'Filter by status' })).toHaveText(
          'All statuses'
        )
        await expect(page.getByRole('combobox', { name: 'Filter by requirement' })).toHaveText(
          'Required and optional'
        )
        await pickFacet(page, 'Filter by status', 'Not set')
        await expect(shownKeys(page)).toHaveText([
          'PENNYLANE_WEBHOOK_SECRET',
          'OPTIONAL_REPORT_EMAIL',
        ])
        await pickFacet(page, 'Filter by status', 'Set')
        await expect(shownKeys(page)).toHaveText(['SYNC_API_TOKEN', 'SYNC_INTERVAL_MINUTES'])
        await pickFacet(page, 'Filter by status', 'All statuses')
        await expect(envRows(page)).toHaveCount(4)
      })

      await test.step('ADMIN-CONFIG-ENV-022: the Required select narrows together with the Status select and the search box', async () => {
        await pickFacet(page, 'Filter by requirement', 'Required')
        await pickFacet(page, 'Filter by status', 'Not set')
        await expect(shownKeys(page)).toHaveText(['PENNYLANE_WEBHOOK_SECRET'])
        await pickFacet(page, 'Filter by requirement', 'Optional')
        await pickFacet(page, 'Filter by status', 'Set')
        await page.getByRole('searchbox', { name: 'Search variables' }).fill('SYNC')
        await expect(shownKeys(page)).toHaveText(['SYNC_INTERVAL_MINUTES'])
        await page.getByRole('searchbox', { name: 'Search variables' }).fill('')
        await pickFacet(page, 'Filter by requirement', 'Required and optional')
        await pickFacet(page, 'Filter by status', 'All statuses')
        await expect(envRows(page)).toHaveCount(4)
      })

      await test.step('ADMIN-CONFIG-ENV-024: the Status and Required filters are drawn as dashed facets', async () => {
        const toolbar = page.getByRole('toolbar').filter({
          has: page.getByRole('searchbox', { name: 'Search variables' }),
        })
        for (const name of ['Filter by status', 'Filter by requirement']) {
          await expect(toolbar.getByRole('combobox', { name })).toHaveCSS(
            'border-top-style',
            'dashed'
          )
        }
      })

      // ── Story: the places, in the reader's words (another config: SSO) ──
      await test.step('ADMIN-CONFIG-ENV-027: the Used by count names each kind in the operator’s language, singular for one and plural otherwise', async () => {
        await startServerWithSchema(signInProvidersApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const usedBy = (key: string) => envRow(page, key).locator('td[data-field="usedByPlaces"]')
        await page.goto('/_admin/env')
        await expect(envRow(page, 'OKTA_CLIENT_SECRET')).toHaveCount(1)
        await expect(usedBy('ENTRA_CLIENT_SECRET')).toHaveText('1 sign-in provider')
        await expect(usedBy('OKTA_CLIENT_SECRET')).toHaveText('2 sign-in providers')
        await expect(usedBy('BILLING_TOKEN')).toHaveText('2 webhooks')
        await expect(usedBy('CRM_CLIENT_SECRET')).toHaveText('1 connection')
        for (const text of await envTable(page)
          .locator('td[data-field="usedByPlaces"]')
          .allInnerTexts()) {
          expect(text, 'a Used by count prints a configuration key').not.toMatch(/\bssos?\b/i)
        }
        // AND: the read keeps each place's kind as the stable key a client
        // filters on, the same for a variable one provider uses as for one two
        // providers share, and carries the noun the count prints beside it
        const englishPlaces = await readPlaceNouns(page)
        expect(englishPlaces('ENTRA_CLIENT_SECRET')).toEqual([
          { kind: 'sso', noun: 'sign-in provider' },
        ])
        expect(englishPlaces('OKTA_CLIENT_SECRET')).toEqual([
          { kind: 'sso', noun: 'sign-in providers' },
          { kind: 'sso', noun: 'sign-in providers' },
        ])
        expect(englishPlaces('BILLING_TOKEN')).toEqual([
          { kind: 'webhook', noun: 'webhooks' },
          { kind: 'webhook', noun: 'webhooks' },
        ])
        expect(englishPlaces('CRM_CLIENT_SECRET')).toEqual([
          { kind: 'connection', noun: 'connection' },
        ])
        const origin = new URL(page.url()).origin
        await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: origin }])
        await page.goto('/_admin/env')
        await expect(envRow(page, 'OKTA_CLIENT_SECRET')).toHaveCount(1)
        await expect(usedBy('ENTRA_CLIENT_SECRET')).toHaveText('1 fournisseur d’identité')
        await expect(usedBy('OKTA_CLIENT_SECRET')).toHaveText('2 fournisseurs d’identité')
        await expect(usedBy('BILLING_TOKEN')).toHaveText('2 webhooks')
        await expect(usedBy('CRM_CLIENT_SECRET')).toHaveText('1 connexion')
        await expect(usedBy('LEGACY_EXPORT_KEY')).toHaveText('—')
        // AND: in French the read keeps every place's kind exactly as in
        // English, only the printed noun changing
        const frenchPlaces = await readPlaceNouns(page)
        expect(frenchPlaces('ENTRA_CLIENT_SECRET')).toEqual([
          { kind: 'sso', noun: 'fournisseur d’identité' },
        ])
        expect(frenchPlaces('OKTA_CLIENT_SECRET')).toEqual([
          { kind: 'sso', noun: 'fournisseurs d’identité' },
          { kind: 'sso', noun: 'fournisseurs d’identité' },
        ])
        expect(frenchPlaces('BILLING_TOKEN')).toEqual([
          { kind: 'webhook', noun: 'webhooks' },
          { kind: 'webhook', noun: 'webhooks' },
        ])
        expect(frenchPlaces('CRM_CLIENT_SECRET')).toEqual([
          { kind: 'connection', noun: 'connexion' },
        ])
        for (const key of [
          'ENTRA_CLIENT_SECRET',
          'OKTA_CLIENT_SECRET',
          'BILLING_TOKEN',
          'CRM_CLIENT_SECRET',
        ]) {
          expect(
            frenchPlaces(key).map((place) => place.kind),
            `${key} reads the same kinds in both languages`
          ).toEqual(englishPlaces(key).map((place) => place.kind))
        }
      })
    }
  )
})

/**
 * ─── ONE SOURCE OF TRUTH FOR `required` ─────────────
 *
 * A declaration with no `required` key. The console resolves it with `required ?? true`
 * (`env-status.ts`), and the boot check (`validate-required-env-vars.ts`) enforces the
 * same default: left unset, the variable refuses the boot. -016 pins both halves on ONE
 * config, so neither surface can be brought in line by moving the other away from the
 * documented default.
 */
const unflaggedApp = {
  name: 'env-unflagged-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  env: [
    // No `required` key: the documented default is `true`.
    { key: 'CRM_SYNC_PASSWORD', description: 'Password for the nightly CRM sync account' },
    // The control: explicitly optional, left unset.
    {
      key: 'CRM_SANDBOX_URL',
      description: 'Sandbox CRM endpoint, used only in staging',
      required: false,
    },
  ],
} as const

test.describe('US-ADMIN-CONFIG-ENV: audit attribution', () => {
  test(
    'ADMIN-CONFIG-ENV-014: a `secret: false` default is disclosed while an unmarked one stays withheld, in the same payload',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring the same shape of variable — a string default —
      // three times, differing ONLY in the marker
      await startServerWithSchema(markerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the env viewer endpoint
      const response = await page.request.get('/api/admin/env')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(envConfigResponseSchema)(await response.json())

      // THEN: the marked-public default comes back verbatim
      const publicVar = byKey(parsed.variables, 'PUBLIC_API_BASE')
      expect(publicVar.hasDefault).toBe(true)
      expect(publicVar.defaultValue).toBe(PUBLIC_DEFAULT)

      // AND: the unmarked one is withheld — reported as PRESENT but not shown.
      // These two live in ONE response on purpose: a spec asserting only the
      // disclosure would pass if the projection echoed every default, and one
      // asserting only the withholding would pass against a projection that emits no
      // `defaultValue` at all. Neither branch alone can distinguish "gated correctly"
      // from "uniformly on" or "uniformly off".
      const unmarked = byKey(parsed.variables, 'UNMARKED_FALLBACK_KEY')
      expect(unmarked.hasDefault).toBe(true)
      expect(unmarked.defaultValue).toBeUndefined()

      // AND: `secret: false` does not invent a default where none is declared.
      // Absence must keep meaning "withheld" ONLY where `hasDefault` is true.
      const noDefault = byKey(parsed.variables, 'NO_DEFAULT_AT_ALL')
      expect(noDefault.hasDefault).toBe(false)
      expect(noDefault.defaultValue).toBeUndefined()

      // AND: the withheld literal is absent from the whole serialised payload,
      // not merely from the field it belongs to — the boundary an operator's
      // browser, proxy and error tracker all see.
      expect(await response.text()).not.toContain(UNMARKED_SECRET_DEFAULT)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-015: an explicit `secret: true` withholds exactly as omission does, and the page shows no default value, disclosed or withheld',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the three-marker-state app
      await startServerWithSchema(markerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the endpoint
      const response = await page.request.get('/api/admin/env')
      const parsed = decodeOrThrow(envConfigResponseSchema)(await response.json())

      // THEN: `secret: true` and an omitted marker are indistinguishable in the
      // output. That equivalence IS the polarity: the marker defaults to true,
      // so a config that never names it is treated exactly as one that opted in
      // explicitly.
      const marked = byKey(parsed.variables, 'MARKED_SECRET_KEY')
      const unmarked = byKey(parsed.variables, 'UNMARKED_FALLBACK_KEY')
      expect(marked.defaultValue).toBeUndefined()
      expect(unmarked.defaultValue).toBeUndefined()
      expect(marked.hasDefault).toBe(true)
      expect(unmarked.hasDefault).toBe(true)

      // AND: the positive control — without it every assertion above would be satisfied
      // by a projection that emits no `defaultValue` ever.
      expect(byKey(parsed.variables, 'PUBLIC_API_BASE').defaultValue).toBe(PUBLIC_DEFAULT)

      // WHEN: the operator reads the PAGE rather than the endpoint
      await page.goto('/_admin/env')

      // THEN: each defaulted variable reads as resolved from its declared
      // default — the fact the page states — and the table shows no default
      // value at all, disclosed or not: the page names where a value comes
      // from, never the value.
      for (const key of ['PUBLIC_API_BASE', 'MARKED_SECRET_KEY', 'UNMARKED_FALLBACK_KEY']) {
        await expect(envCell(page, key, 'source')).toHaveText('From the declared default')
      }
      await expect(envTable(page)).not.toContainText(PUBLIC_DEFAULT)

      // AND: neither withheld literal reaches the DOM. A1 is explicit that
      // masking in the UI is not redaction — so it is asserted against the
      // rendered HTML, not against the fetched JSON alone.
      const html = await page.content()
      expect(html).not.toContain(MARKED_SECRET_DEFAULT)
      expect(html).not.toContain(UNMARKED_SECRET_DEFAULT)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-016: a variable declared without a required key shows as required, and the boot check enforces the same answer',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the unflagged variable IS set, so the instance can boot and the
      // operator can read the console
      await startServerWithSchema(unflaggedApp, {
        adminBootstrap: ADMIN,
        env: { CRM_SYNC_PASSWORD: 'LEAKCANARY-crm-sync-7f3a' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the env status
      const response = await page.request.get('/api/admin/env')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(envConfigResponseSchema)(await response.json())

      // THEN: the omitted flag reads as required, the explicit `false` as
      // optional — the endpoint half
      expect(byKey(parsed.variables, 'CRM_SYNC_PASSWORD').required).toBe(true)
      expect(byKey(parsed.variables, 'CRM_SANDBOX_URL').required).toBe(false)

      // AND: the page says the same thing on each row
      await page.goto('/_admin/env')
      await expect(envCell(page, 'CRM_SYNC_PASSWORD', 'required')).toHaveText('Required')
      await expect(envCell(page, 'CRM_SANDBOX_URL', 'required')).toHaveText('Optional')

      // WHEN: the same config boots with the unflagged variable NOT set
      // THEN: boot refuses and names it — the answer the console gave above
      await expect(startServerWithSchema(unflaggedApp, { adminBootstrap: ADMIN })).rejects.toThrow(
        /Required environment variable is not set: CRM_SYNC_PASSWORD/
      )
    }
  )
})

/**
 * An app whose variables are referenced from three kinds of place: a table
 * webhook header (twice, from two webhooks), a connection credential, and
 * nowhere at all. The places are named the way `sovrium validate` names an
 * undeclared reference, so the console and the CLI describe one location in
 * one wording.
 */
const usageApp = {
  name: 'env-usage-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  env: [
    { key: 'BILLING_TOKEN', description: 'Bearer token for the billing relay', required: false },
    { key: 'CRM_CLIENT_SECRET', description: 'OAuth client secret of the CRM', required: false },
    { key: 'LEGACY_EXPORT_KEY', description: 'Key of the retired export job', required: false },
  ],
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
      webhooks: [
        {
          name: 'billing-bearer',
          url: 'https://billing.example.com/hooks/orders',
          events: ['create'],
          auth: { type: 'bearer', token: '$env.BILLING_TOKEN' },
        },
        {
          name: 'ledger-mirror',
          url: 'https://ledger.example.com/hooks/orders',
          events: ['update'],
          auth: { type: 'bearer', token: '$env.BILLING_TOKEN' },
        },
      ],
    },
  ],
  connections: [
    {
      name: 'crm',
      type: 'oauth2',
      label: 'CRM',
      props: {
        provider: 'hubspot',
        clientId: 'crm-client-id',
        clientSecret: '$env.CRM_CLIENT_SECRET',
        authorizationUrl: 'https://crm.example.com/oauth/authorize',
        tokenUrl: 'https://crm.example.com/oauth/token',
        scopes: ['contacts'],
      },
    },
  ],
} as const

/**
 * The usage app plus single sign-on: one Okta client registered as two
 * buttons, one per email domain the company owns (acme.example and acme.test), and a
 * second identity provider for a subsidiary. So `OKTA_CLIENT_SECRET` is used by
 * TWO sign-in providers and `ENTRA_CLIENT_SECRET` by ONE — the pair that tells
 * a translated, inflected noun from a raw key with an English `s`: French
 * inflects the head of « fournisseur d’identité », not its tail.
 */
const signInProvidersApp = {
  ...usageApp,
  name: 'env-sign-in-providers-app',
  env: [
    ...usageApp.env,
    { key: 'OKTA_CLIENT_SECRET', description: 'Secret of the Okta OIDC client', required: false },
    {
      key: 'ENTRA_CLIENT_SECRET',
      description: 'Secret of the subsidiary’s Entra ID client',
      required: false,
    },
  ],
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    sso: [
      {
        id: 'okta-acme-com',
        type: 'oidc',
        label: 'Sign in with Okta',
        domains: ['acme.example'],
        oidc: {
          issuer: 'https://acme.okta.com',
          clientId: 'acme-okta-client',
          clientSecret: '$env.OKTA_CLIENT_SECRET',
        },
      },
      {
        id: 'okta-acme-fr',
        type: 'oidc',
        label: 'Se connecter avec Okta',
        domains: ['acme.test'],
        oidc: {
          issuer: 'https://acme.okta.com',
          clientId: 'acme-okta-client',
          clientSecret: '$env.OKTA_CLIENT_SECRET',
        },
      },
      {
        id: 'entra-subsidiary',
        type: 'oidc',
        label: 'Sign in with Entra ID',
        domains: ['acme-logistics.example'],
        oidc: {
          issuer: 'https://login.microsoftonline.com/acme-logistics/v2.0',
          clientId: 'acme-logistics-client',
          clientSecret: '$env.ENTRA_CLIENT_SECRET',
        },
      },
    ],
  },
} as const

test.describe('US-ADMIN-CONFIG-ENV: each variable says where the configuration uses it', () => {
  test(
    'ADMIN-CONFIG-ENV-017: each variable lists in usedBy every place the configuration references it, in document order and worded as validate words a reference; an unreferenced variable has an empty usedBy',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app referencing BILLING_TOKEN from two webhooks,
      // CRM_CLIENT_SECRET from a connection, and LEGACY_EXPORT_KEY from nowhere
      await startServerWithSchema(usageApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the environment
      const response = await page.request.get('/api/admin/env')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        readonly variables: ReadonlyArray<{ readonly key: string; readonly usedBy?: unknown }>
      }
      const usedBy = (key: string) => body.variables.find((v) => v.key === key)?.usedBy

      // THEN: a variable referenced twice names both places, in document order
      expect(usedBy('BILLING_TOKEN')).toEqual([
        "Table 'orders' webhook 'billing-bearer' auth.token",
        "Table 'orders' webhook 'ledger-mirror' auth.token",
      ])

      // AND: a connection credential is named by its connection and prop
      expect(usedBy('CRM_CLIENT_SECRET')).toEqual(["Connection 'crm' props.clientSecret"])

      // AND: a declared variable nothing references reads as unused — an empty
      // list, never a missing key — which is the cleanup hint the field exists for
      expect(usedBy('LEGACY_EXPORT_KEY')).toEqual([])
    }
  )

  // ==========================================================================
  // ONE STATUS SENTENCE PER VARIABLE
  //
  // A required variable declared with `default: ''` and left unset has no fallback: an
  // empty default supplies nothing. The page therefore reads "Required" and "Not set"
  // for it, never "Has a default", and one alert line above the table names every
  // required variable left unset.

  test(
    'ADMIN-CONFIG-ENV-018: a declared empty default is reported as no default, on the wire and in the Source column of the page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A required variable whose declared default is the empty string,
      // left unset — beside one whose default is a real value, as the control
      await startServerWithSchema(requiredUnsetApp, {
        adminBootstrap: ADMIN,
        env: { SYNC_API_TOKEN: 'set-so-the-boot-check-passes' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin reads the environment
      const response = await page.request.get('/api/admin/env')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(envConfigResponseSchema)(await response.json())
      const empty = parsed.variables.find((v) => v.key === 'PENNYLANE_WEBHOOK_SECRET')
      const real = parsed.variables.find((v) => v.key === 'SYNC_INTERVAL_MINUTES')

      // THEN: The empty default is no default — nothing to fall back on
      expect(empty?.hasDefault).toBe(false)
      expect(empty?.defaultState).toBe('none')
      expect(empty?.isSet).toBe(false)
      expect(empty?.source).toBe('unset')

      // AND — THE CONTROL: a real default still reports as one
      expect(real?.hasDefault).toBe(true)
      expect(real?.defaultState).not.toBe('none')

      // WHEN: The admin opens the page
      await page.goto('/_admin/env')

      // THEN: The empty-default row reads as required, not set, and resolved
      // from nowhere — no "from the declared default", since there is none
      await expect(envCell(page, 'PENNYLANE_WEBHOOK_SECRET', 'required')).toHaveText('Required')
      await expect(envCell(page, 'PENNYLANE_WEBHOOK_SECRET', 'isSet')).toHaveText('Not set')
      await expect(envCell(page, 'PENNYLANE_WEBHOOK_SECRET', 'source')).toHaveText('—')
      await expect(envRow(page, 'PENNYLANE_WEBHOOK_SECRET')).not.toContainText(/default/i)

      // AND — THE CONTROL: the real default still reads as one
      await expect(envCell(page, 'SYNC_INTERVAL_MINUTES', 'source')).toHaveText(
        'From the declared default'
      )
    }
  )

  test(
    'ADMIN-CONFIG-ENV-019: every cell of a variable row holds a fact, and none starts with an orphan separator',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Variables in every hint state — required and optional, with and
      // without a default, used and unused
      await startServerWithSchema(requiredUnsetApp, {
        adminBootstrap: ADMIN,
        env: { SYNC_API_TOKEN: 'set-so-the-boot-check-passes' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens the page
      await page.goto('/_admin/env')
      for (const { key } of requiredUnsetApp.env) {
        await expect(envRow(page, key)).toHaveCount(1)
      }

      // THEN: Every cell of every row holds a fact, and none opens on "·" — a
      // separator joins two facts, and one with nothing before it is a gap
      // where a fact was dropped. An empty Used by reads "—", a whole value.
      const cells = envTable(page).locator('td[data-field]')
      await expect(cells).toHaveCount(requiredUnsetApp.env.length * 5)
      for (const text of await cells.allInnerTexts()) {
        expect(text.trim().length, 'a cell of the env table is empty').toBeGreaterThan(0)
        expect(text.trim(), `a cell opens on a separator: "${text}"`).not.toMatch(/^[·•|]/)
      }
    }
  )

  test(
    'ADMIN-CONFIG-ENV-020: a required variable left unset is named in one alert line above the table, and no alert shows when every required variable is set',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: One required variable unset (its declared default is empty), one
      // required variable set, and an optional one unset
      await startServerWithSchema(requiredUnsetApp, {
        adminBootstrap: ADMIN,
        env: { SYNC_API_TOKEN: 'set-for-the-alert-control' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin reads the environment
      const response = await page.request.get('/api/admin/env')
      const body = (await response.json()) as { readonly requiredUnset?: readonly string[] }

      // THEN: The read names exactly the required variables that are unset —
      // not the set one, not the optional one
      expect(body.requiredUnset).toEqual(['PENNYLANE_WEBHOOK_SECRET'])

      // WHEN: The admin opens the page
      await page.goto('/_admin/env')

      // THEN: One alert line names it
      const alert = page.getByTestId('config-env-required-unset')
      await expect(alert).toHaveCount(1)
      await expect(alert).toHaveAttribute('role', 'alert')
      await expect(alert).toContainText('PENNYLANE_WEBHOOK_SECRET is required and not set')
      await expect(alert).not.toContainText('SYNC_API_TOKEN')
      await expect(alert).not.toContainText('OPTIONAL_REPORT_EMAIL')

      // AND: It sits above the table it summarises
      await expect(envTable(page)).toBeVisible()
      const alertTop = (await alert.boundingBox())?.y ?? Number.POSITIVE_INFINITY
      const tableTop = (await envTable(page).boundingBox())?.y ?? 0
      expect(alertTop).toBeLessThan(tableTop)

      // AND: A variable nothing references reads "—" in its Used by column
      await expect(envCell(page, 'OPTIONAL_REPORT_EMAIL', 'usedByPlaces')).toHaveText('—')

      // WHEN: Every required variable is set
      await startServerWithSchema(requiredUnsetApp, {
        adminBootstrap: ADMIN,
        freshDatabase: true,
        env: {
          SYNC_API_TOKEN: 'set-for-the-alert-control',
          PENNYLANE_WEBHOOK_SECRET: 'set-now-so-nothing-is-missing',
        },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const settled = (await (await page.request.get('/api/admin/env')).json()) as {
        readonly requiredUnset?: readonly string[]
      }
      await page.goto('/_admin/env')

      // THEN: The read names none, and the page shows no alert — an alert that
      // is always there says nothing
      expect(settled.requiredUnset ?? []).toEqual([])
      await expect(envRow(page, 'PENNYLANE_WEBHOOK_SECRET')).toHaveCount(1)
      await expect(page.getByTestId('config-env-required-unset')).toHaveCount(0)
    }
  )
})

// ============================================================================
// STATUS AND REQUIRED FACETS
//
// Two selects stand beside the search box: Status (Set / Not set) and Required
// (Required / Optional). Each publishes a CONDITION on the grid's channel — `isSet eq
// true|false`, `required eq true|false`. `GET /api/admin/env` applies no filter, so the
// grid itself keeps the rows that satisfy every published condition and the search
// term; the empty choice withdraws one.
//
// The fixture is `requiredUnsetApp`, whose four variables hold each pairing
// once: PENNYLANE_WEBHOOK_SECRET required and not set, SYNC_API_TOKEN required
// and set, SYNC_INTERVAL_MINUTES optional and set from its default,
// OPTIONAL_REPORT_EMAIL optional and not set.
// ============================================================================

/** The table's variable rows. */
const envRows = (page: Page) => envTable(page).locator('tbody tr[data-row-id]')

/** The Variable cell of every row on screen, in order. */
const shownKeys = (page: Page) => envRows(page).locator('td[data-field="key"]')

/**
 * Pick one choice of a toolbar select. The control is an island — a combobox
 * trigger and a listbox — so `selectOption` does not drive it.
 */
const pickFacet = async (page: Page, name: string, option: string): Promise<void> => {
  await page.getByRole('combobox', { name }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

/** Boot the four-variable app, sign the admin in and open the page. */
async function openEnvPage(fixtures: {
  readonly page: Page
  readonly startServerWithSchema: (
    app: typeof requiredUnsetApp,
    options: { adminBootstrap: typeof ADMIN; env: Record<string, string> }
  ) => Promise<unknown>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
}): Promise<void> {
  await fixtures.startServerWithSchema(requiredUnsetApp, {
    adminBootstrap: ADMIN,
    env: { SYNC_API_TOKEN: 'set-so-the-boot-check-passes' },
  })
  await fixtures.signIn({ email: ADMIN.email, password: ADMIN.password })
  await fixtures.page.goto('/_admin/env')
  await expect(envRows(fixtures.page)).toHaveCount(4)
}

test.describe('US-ADMIN-CONFIG-ENV: narrow the variables by status and by requirement', () => {
  test(
    'ADMIN-CONFIG-ENV-021: the Status select beside the search box starts on "All statuses", narrows the table to the variables that are set, or to those that are not, and its empty choice restores every row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: four declared variables, two set and two not, on the page
      await openEnvPage({ page, startServerWithSchema, signIn })

      // THEN: both selects start on their empty choice, and say so in words —
      // the closed control reads what it is filtering by, never a generic
      // "Select…" that reads as a control holding nothing
      const status = page.getByRole('combobox', { name: 'Filter by status' })
      const requirement = page.getByRole('combobox', { name: 'Filter by requirement' })
      await expect(status).toHaveText('All statuses')
      await expect(requirement).toHaveText('Required and optional')
      for (const control of [status, requirement]) {
        await expect(control).not.toContainText('Select')
      }

      // WHEN: the admin picks "Not set" in the Status select
      await pickFacet(page, 'Filter by status', 'Not set')

      // THEN: only the two unset variables are left
      await expect(shownKeys(page)).toHaveText([
        'PENNYLANE_WEBHOOK_SECRET',
        'OPTIONAL_REPORT_EMAIL',
      ])

      // WHEN: the admin picks "Set" instead
      await pickFacet(page, 'Filter by status', 'Set')

      // THEN: only the two variables this instance resolved are left
      await expect(shownKeys(page)).toHaveText(['SYNC_API_TOKEN', 'SYNC_INTERVAL_MINUTES'])

      // WHEN: the admin returns the select to its empty choice
      await pickFacet(page, 'Filter by status', 'All statuses')

      // THEN: all four variables are back, under the empty choice's own words
      await expect(envRows(page)).toHaveCount(4)
      await expect(status).toHaveText('All statuses')
    }
  )

  test(
    'ADMIN-CONFIG-ENV-022: the Required select narrows the table to required or to optional variables, together with the Status select and the search box, and the empty choices restore every row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: four declared variables, two required and two optional, on the page
      await openEnvPage({ page, startServerWithSchema, signIn })

      // WHEN: the admin picks "Required" in the Required select
      await pickFacet(page, 'Filter by requirement', 'Required')

      // THEN: only the two required variables are left
      await expect(shownKeys(page)).toHaveText(['PENNYLANE_WEBHOOK_SECRET', 'SYNC_API_TOKEN'])

      // WHEN: the admin also picks "Not set" in the Status select
      await pickFacet(page, 'Filter by status', 'Not set')

      // THEN: both conditions hold at once — the one required variable left unset
      await expect(shownKeys(page)).toHaveText(['PENNYLANE_WEBHOOK_SECRET'])

      // WHEN: the admin switches to "Optional" and searches for "SYNC"
      await pickFacet(page, 'Filter by requirement', 'Optional')
      await pickFacet(page, 'Filter by status', 'Set')
      await page.getByRole('searchbox', { name: 'Search variables' }).fill('SYNC')

      // THEN: the search narrows within the selects — the optional variable set
      // from its default, not the required SYNC_API_TOKEN the term also matches
      await expect(shownKeys(page)).toHaveText(['SYNC_INTERVAL_MINUTES'])

      // WHEN: the admin clears the search and returns both selects to their empty choices
      await page.getByRole('searchbox', { name: 'Search variables' }).fill('')
      await pickFacet(page, 'Filter by requirement', 'Required and optional')
      await pickFacet(page, 'Filter by status', 'All statuses')

      // THEN: all four variables are back
      await expect(envRows(page)).toHaveCount(4)
    }
  )
})

// ============================================================================
// PLAIN « USED BY » AND DASHED FACETS
//
// DEC-1689 point 15. A count of the places a variable is used, in words, stands in its
// cell, never a configuration path (« Automation 'stock-count' triggers[0].auth.token
// »), a sentence only the config's author can read; and the two filters are drawn
// dashed, as in every other filter toolbar of the console.

test.describe('US-ADMIN-CONFIG-ENV: the page reads in plain words', () => {
  test(
    'ADMIN-CONFIG-ENV-023: the Used by cell counts what uses each variable, by kind in plain nouns — « 2 webhooks », « 1 connection » — never a configuration path, and pressing it shows each place; an unused variable still reads « — »',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app referencing BILLING_TOKEN from two webhooks,
      // CRM_CLIENT_SECRET from a connection, and LEGACY_EXPORT_KEY from nowhere
      await startServerWithSchema(usageApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Environment page
      await page.goto('/_admin/env')
      const usedBy = (key: string) => envRow(page, key).locator('td[data-field="usedByPlaces"]')
      await expect(envRow(page, 'BILLING_TOKEN')).toHaveCount(1)

      // THEN: each cell counts what uses the variable, in words
      await expect(usedBy('BILLING_TOKEN')).toHaveText('2 webhooks')
      await expect(usedBy('CRM_CLIENT_SECRET')).toHaveText('1 connection')
      await expect(usedBy('LEGACY_EXPORT_KEY')).toHaveText('—')

      // AND: no cell prints a configuration path
      for (const text of await envTable(page)
        .locator('td[data-field="usedByPlaces"]')
        .allInnerTexts()) {
        expect(text, 'a Used by cell prints a configuration path').not.toMatch(
          /'|\[\d+\]|\.token|props\./
        )
      }

      // WHEN: the admin presses the count of BILLING_TOKEN
      await usedBy('BILLING_TOKEN')
        .getByRole('button', { name: /2 webhooks/ })
        .click()

      // THEN: each place it is used is shown, one press away
      await expect(page.getByText(/Billing bearer/)).toBeVisible()
      await expect(page.getByText(/Ledger mirror/)).toBeVisible()
    }
  )

  test(
    'ADMIN-CONFIG-ENV-024: the Status and Required filters beside the search box are drawn as dashed facets, as every filter of a console toolbar is',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the four-variable app, on the page
      await openEnvPage({ page, startServerWithSchema, signIn })

      // WHEN: the admin reads the toolbar
      const toolbar = page.getByRole('toolbar').filter({
        has: page.getByRole('searchbox', { name: 'Search variables' }),
      })
      await expect(toolbar).toBeVisible()

      // THEN: each filter is a dashed facet, as shadcn's data-table toolbar
      // draws one, and as the run history draws its own
      for (const name of ['Filter by status', 'Filter by requirement']) {
        const facet = toolbar.getByRole('combobox', { name })
        await expect(facet, name).toBeVisible()
        await expect(facet, `${name} is drawn solid`).toHaveCSS('border-top-style', 'dashed')
      }
    }
  )
})

// ============================================================================
// THE PLACES, IN WORDS, IN THEIR BOX
//
// DEC-1689 point 16. What the count opens names each place in words and stays inside
// its box, and its trigger says whether it is open or shut. The trigger is a target of
// at least 24px.

/**
 * `usageApp` plus one automation reading CARRIER_URL from two of its actions:
 * a filter's condition and an http request's address. The automation declares
 * a label; the table, the webhooks and the actions do not, so the words show
 * both a declared label and names made readable.
 */
const placesApp = {
  ...usageApp,
  env: [
    ...usageApp.env,
    { key: 'CARRIER_URL', description: 'Where new orders are posted', required: false },
  ],
  automations: [
    {
      name: 'notify-carrier',
      label: 'New order — tell the carrier',
      trigger: { type: 'record', table: 'orders', events: ['create'] },
      actions: [
        {
          name: 'onlyWithAnAddress',
          type: 'filter',
          operator: 'continue',
          props: {
            condition: { conditions: [{ field: '$env.CARRIER_URL', operator: 'isNotEmpty' }] },
            onFalse: 'stop',
          },
        },
        {
          name: 'sendDispatch',
          type: 'http',
          operator: 'request',
          props: {
            method: 'POST',
            url: '$env.CARRIER_URL',
            body: { total: '{{trigger.data.record.total}}' },
          },
        },
      ],
    },
  ],
} as const

/** The box a disclosure trigger names in `aria-controls`. */
const controlledBy = async (page: Page, trigger: Locator): Promise<Locator> => {
  await expect(trigger, 'the Used by trigger names no box in aria-controls').toHaveAttribute(
    'aria-controls',
    /\S/
  )
  const id = await trigger.getAttribute('aria-controls')
  return page.locator(`[id="${String(id)}"]`)
}

test.describe('US-ADMIN-CONFIG-ENV: the places, in words', () => {
  test(
    'ADMIN-CONFIG-ENV-025: pressing a Used by count lists each place in plain words — the thing by its label or its name made readable, the step inside it, then the setting, as « New order — tell the carrier → action Send dispatch, URL » — never a configuration path, and the read carries those words beside usedBy',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app reading CARRIER_URL from an automation's two actions,
      // BILLING_TOKEN from two webhooks and CRM_CLIENT_SECRET from a connection
      await startServerWithSchema(placesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the environment
      const response = await page.request.get('/api/admin/env')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        readonly variables: ReadonlyArray<{
          readonly key: string
          readonly usedBy?: readonly string[]
          readonly usedByPlaces?: unknown
        }>
      }
      const variable = (key: string) => body.variables.find((v) => v.key === key)

      // THEN: each place is also named in words, by its kind and as an
      // operator reads it, in the order of usedBy. The kind is the stable
      // singular key a client filters on (« action », « webhook »); the noun
      // beside it is what the Used by count prints, inflected for how many of
      // the variable's places share the kind: two actions read « actions »,
      // one connection « connection »
      expect(variable('CARRIER_URL')?.usedByPlaces).toEqual([
        {
          kind: 'action',
          noun: 'actions',
          words: 'New order — tell the carrier → action Only with an address, Condition field',
        },
        {
          kind: 'action',
          noun: 'actions',
          words: 'New order — tell the carrier → action Send dispatch, URL',
        },
      ])
      expect(variable('BILLING_TOKEN')?.usedByPlaces).toEqual([
        { kind: 'webhook', noun: 'webhooks', words: 'Orders → webhook Billing bearer, Auth token' },
        { kind: 'webhook', noun: 'webhooks', words: 'Orders → webhook Ledger mirror, Auth token' },
      ])
      expect(variable('CRM_CLIENT_SECRET')?.usedByPlaces).toEqual([
        { kind: 'connection', noun: 'connection', words: 'CRM → Client secret' },
      ])
      expect(variable('LEGACY_EXPORT_KEY')?.usedByPlaces).toEqual([])

      // AND: usedBy itself is unchanged, the words sitting beside it
      expect(variable('CRM_CLIENT_SECRET')?.usedBy).toEqual(["Connection 'crm' props.clientSecret"])

      // WHEN: the admin presses the count of CARRIER_URL on the page
      await page.goto('/_admin/env')
      const trigger = envRow(page, 'CARRIER_URL')
        .locator('td[data-field="usedByPlaces"]')
        .getByRole('button', { name: /2 actions/ })
      await trigger.click()
      const places = await controlledBy(page, trigger)

      // THEN: the box lists the two places in those words, and no path
      await expect(places.getByRole('listitem')).toHaveText([
        'New order — tell the carrier → action Only with an address, Condition field',
        'New order — tell the carrier → action Send dispatch, URL',
      ])
      await expect(places).not.toContainText(/'|props\.|\[\d+\]/)
    }
  )

  test(
    'ADMIN-CONFIG-ENV-026: a Used by count is a disclosure: its own box is at least 24px tall on a row that stays 36px, it says whether its places are shown with aria-expanded and names their box with aria-controls, and the places stay inside that box, which stays on screen',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same app, on a laptop
      await page.setViewportSize({ width: 1440, height: 900 })
      await startServerWithSchema(placesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Environment page
      await page.goto('/_admin/env')
      const row = envRow(page, 'CARRIER_URL')
      const trigger = row
        .locator('td[data-field="usedByPlaces"]')
        .getByRole('button', { name: /2 actions/ })
      await expect(trigger).toBeVisible()

      // THEN: the count's own box is a 24px target — the button itself, not a
      // layer around it — and the row keeps the grid's 36px
      const own = await trigger.boundingBox()
      expect
        .soft(Math.round(own?.height ?? 0), 'the count is under 24px tall')
        .toBeGreaterThanOrEqual(24)
      expect
        .soft(Math.round((await row.boundingBox())?.height ?? 0), 'the count grows its row')
        .toBe(36)

      // AND: it says its places are shut, and names the box they open in
      await expect.soft(trigger).toHaveAttribute('aria-expanded', 'false')
      const places = await controlledBy(page, trigger)

      // WHEN: the admin presses it
      await trigger.click()

      // THEN: it says its places are shown, and they are
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      await expect(places).toBeVisible()

      // AND: every place stays inside the box — no line runs past its edge —
      // and the box stays wholly on screen
      const spill = await places.evaluate((box) => {
        const edge = box.getBoundingClientRect()
        return {
          scrolls: box.scrollWidth - box.clientWidth,
          past: Array.from(box.querySelectorAll('li'))
            .map((item) => Math.round(item.getBoundingClientRect().right - edge.right))
            .filter((overshoot) => overshoot > 0),
          offScreen: Math.round(edge.right - window.innerWidth),
        }
      })
      expect.soft(spill.scrolls, 'a place runs past the box').toBeLessThanOrEqual(0)
      expect.soft(spill.past, 'places reaching past the box edge').toEqual([])
      expect.soft(spill.offScreen, 'the box runs off the screen').toBeLessThanOrEqual(0)

      // WHEN: the admin presses Escape
      await page.keyboard.press('Escape')

      // THEN: the places are shut again, and the trigger says so
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await expect(places).toBeHidden()
    }
  )

  test(
    'ADMIN-CONFIG-ENV-027: the Used by count names each kind in the operator’s language, singular for one and plural otherwise — « 1 sign-in provider », « 2 fournisseurs d’identité » — never a configuration key such as « sso »',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app whose OKTA_CLIENT_SECRET is used by two sign-in
      // providers, ENTRA_CLIENT_SECRET by one, BILLING_TOKEN by two webhooks
      // and CRM_CLIENT_SECRET by one connection
      await startServerWithSchema(signInProvidersApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const usedBy = (key: string) => envRow(page, key).locator('td[data-field="usedByPlaces"]')

      // WHEN: the admin opens the Environment page in English
      await page.goto('/_admin/env')
      await expect(envRow(page, 'OKTA_CLIENT_SECRET')).toHaveCount(1)

      // THEN: each count reads a noun, singular for one and plural for two
      await expect(usedBy('ENTRA_CLIENT_SECRET')).toHaveText('1 sign-in provider')
      await expect(usedBy('OKTA_CLIENT_SECRET')).toHaveText('2 sign-in providers')
      await expect(usedBy('BILLING_TOKEN')).toHaveText('2 webhooks')
      await expect(usedBy('CRM_CLIENT_SECRET')).toHaveText('1 connection')

      // AND: no count prints the configuration's own key for the place
      for (const text of await envTable(page)
        .locator('td[data-field="usedByPlaces"]')
        .allInnerTexts()) {
        expect(text, 'a Used by count prints a configuration key').not.toMatch(/\bssos?\b/i)
      }

      // AND: the read keeps each place's kind as the stable key a client
      // filters on, the same for a variable one provider uses as for one two
      // providers share, and carries the noun the count prints beside it
      const englishPlaces = await readPlaceNouns(page)
      expect(englishPlaces('ENTRA_CLIENT_SECRET')).toEqual([
        { kind: 'sso', noun: 'sign-in provider' },
      ])
      expect(englishPlaces('OKTA_CLIENT_SECRET')).toEqual([
        { kind: 'sso', noun: 'sign-in providers' },
        { kind: 'sso', noun: 'sign-in providers' },
      ])
      expect(englishPlaces('BILLING_TOKEN')).toEqual([
        { kind: 'webhook', noun: 'webhooks' },
        { kind: 'webhook', noun: 'webhooks' },
      ])
      expect(englishPlaces('CRM_CLIENT_SECRET')).toEqual([
        { kind: 'connection', noun: 'connection' },
      ])

      // WHEN: the admin opens the same page in French
      const origin = new URL(page.url()).origin
      await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: origin }])
      await page.goto('/_admin/env')
      await expect(envRow(page, 'OKTA_CLIENT_SECRET')).toHaveCount(1)

      // THEN: the nouns are French, the plural inflecting the head of the
      // noun (« fournisseurs d’identité », never « fournisseur d’identités »)
      await expect(usedBy('ENTRA_CLIENT_SECRET')).toHaveText('1 fournisseur d’identité')
      await expect(usedBy('OKTA_CLIENT_SECRET')).toHaveText('2 fournisseurs d’identité')
      await expect(usedBy('BILLING_TOKEN')).toHaveText('2 webhooks')
      await expect(usedBy('CRM_CLIENT_SECRET')).toHaveText('1 connexion')
      await expect(usedBy('LEGACY_EXPORT_KEY')).toHaveText('—')

      // AND: in French the read keeps every place's kind exactly as in
      // English, only the printed noun changing
      const frenchPlaces = await readPlaceNouns(page)
      expect(frenchPlaces('ENTRA_CLIENT_SECRET')).toEqual([
        { kind: 'sso', noun: 'fournisseur d’identité' },
      ])
      expect(frenchPlaces('OKTA_CLIENT_SECRET')).toEqual([
        { kind: 'sso', noun: 'fournisseurs d’identité' },
        { kind: 'sso', noun: 'fournisseurs d’identité' },
      ])
      expect(frenchPlaces('BILLING_TOKEN')).toEqual([
        { kind: 'webhook', noun: 'webhooks' },
        { kind: 'webhook', noun: 'webhooks' },
      ])
      expect(frenchPlaces('CRM_CLIENT_SECRET')).toEqual([{ kind: 'connection', noun: 'connexion' }])
      for (const key of [
        'ENTRA_CLIENT_SECRET',
        'OKTA_CLIENT_SECRET',
        'BILLING_TOKEN',
        'CRM_CLIENT_SECRET',
      ]) {
        expect(
          frenchPlaces(key).map((place) => place.kind),
          `${key} reads the same kinds in both languages`
        ).toEqual(englishPlaces(key).map((place) => place.kind))
      }
    }
  )
})
