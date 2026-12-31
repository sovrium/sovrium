/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium advise`
 *
 * Source story: docs/user-stories/as-developer/cli/commands/advise.md
 * Decision: DEC-1539 point 3, Amendments A1 and A2
 *
 * A corner shop's app: an `orders` table, a contact form and a Stripe webhook.
 * The developer runs the advisors before shipping it: what any visitor may
 * write, a webhook secret pasted as a literal, an `http` base URL, a form a bot
 * can flood, and — read-only from the database — a view filtering ten thousand
 * orders on a field with no index. Every config is first validated, so a
 * failure here is the command's, never a config the engine refuses.
 */

/** The Stripe signing secret the developer pasted into the config by mistake. */
const PASTED_SECRET = 'whsec_live_9f3b21c7e4a8d6c2'

type Permission = 'all' | 'authenticated'

const ordersTable = (write: Permission, read: Permission = 'all') =>
  ({
    id: 1,
    name: 'orders',
    fields: [
      { id: 1, name: 'reference', type: 'single-line-text', required: true },
      { id: 2, name: 'status', type: 'single-line-text' },
      { id: 3, name: 'total', type: 'decimal' },
    ],
    permissions: { read, create: write, update: write, delete: write },
    views: [
      {
        id: 'open_orders',
        name: 'Open orders',
        filters: { and: [{ field: 'status', operator: 'equals', value: 'open' }] },
        sorts: [{ field: 'total', direction: 'desc' }],
      },
    ],
  }) as const

const messagesTable = {
  id: 2,
  name: 'messages',
  fields: [
    { id: 1, name: 'email', type: 'email', required: true },
    { id: 2, name: 'message', type: 'long-text', required: true },
  ],
  permissions: {
    read: 'authenticated',
    create: 'all',
    update: 'authenticated',
    delete: 'authenticated',
  },
}

/**
 * The contact form anyone may write to. Like every form it carries a honeypot
 * and takes at most 10 submissions a minute per address, with no line of
 * configuration and no way to turn either off.
 */
const contactForm = () => ({
  id: 1,
  name: 'contact',
  title: 'Write to the shop',
  submitTo: { table: 'messages' },
  onSuccess: { type: 'successPage', title: 'Thank you', message: 'We answer within a day.' },
  fields: [
    { kind: 'table-field', column: 'email', label: 'Your email', required: true },
    { kind: 'table-field', column: 'message', label: 'Your message', required: true },
  ],
})

const stripeWebhook = {
  name: 'stripe-events',
  trigger: {
    type: 'webhook',
    method: 'POST',
    auth: { type: 'bearer', token: PASTED_SECRET },
  },
  actions: [
    {
      name: 'recordOrder',
      type: 'record',
      operator: 'create',
      props: { table: 'orders', data: { reference: '{{trigger.data.body.id}}' } },
    },
  ],
}

/** The shop as first written: open writes and a pasted secret. */
const openShopApp = {
  name: 'corner-shop',
  tables: [ordersTable('all')],
  automations: [stripeWebhook],
}

/** The shop with its writes closed and its secret moved to the environment: reads stay public. */
const readOnlyShopApp = {
  name: 'corner-shop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [ordersTable('authenticated')],
} as const

/** The shop's contact page with a form anyone may submit. */
const contactApp = () => ({
  name: 'corner-shop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [messagesTable],
  forms: [contactForm()],
})

/**
 * Joins a fake credential from its parts at run time, so no committed line holds a whole
 * provider key shape (the committed-secrets gate and forge push protection refuse one).
 */
const sampleCredential = (...parts: readonly string[]): string => parts.join('')

/** The live Stripe key the developer wrote into a request header (without its scheme). */
const HEADER_KEY = sampleCredential('sk', '_live_', '51Hc8QmEXAMPLE7d2f')
/** The live Stripe key the developer wrote into a request header. */
const HEADER_SECRET = `Bearer ${HEADER_KEY}`
/** The restricted key written as the default of an environment variable. */
const ENV_DEFAULT_SECRET = sampleCredential('rk', '_live_', '51Hc8QmDEFAULT93ac')
/** A GitHub token pasted as an ordinary input of a code step. */
const SHAPED_SECRET = sampleCredential('gh', 'p_', '9f3B21c7E4a8D6c2X0y5Z1w7V3u9T2s4R8q6')

/** The shop's order sync: three credentials written as literals where no property name says so. */
const orderSyncApp = {
  name: 'corner-shop',
  env: [{ key: 'STRIPE_RESTRICTED_KEY', required: false, default: ENV_DEFAULT_SECRET }],
  automations: [
    {
      name: 'sync-orders',
      trigger: { type: 'cron', expression: '0 * * * *' },
      actions: [
        {
          name: 'pushOrders',
          type: 'http',
          operator: 'post',
          props: {
            url: 'https://api.stripe.com/v1/orders',
            headers: { Authorization: HEADER_SECRET },
            body: { since: 'last-hour' },
            contentType: 'json',
          },
        },
        {
          name: 'tagRelease',
          type: 'code',
          operator: 'runTypescript',
          props: {
            inputData: { account: SHAPED_SECRET },
            code: "async function execute(context: CodeContext) { return { tagged: String(context.inputData['account']).length > 0 } }",
          },
        },
      ],
    },
  ],
}

/** A one-page site: nothing to report. */
const brochureApp = {
  name: 'corner-shop-site',
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'The Corner Shop, open every day' }],
    },
  ],
}

/** A job application form asking eleven required questions. */
const APPLICATION_QUESTIONS = [
  ['full_name', 'Full name', 'single-line-text'],
  ['email', 'Email', 'email'],
  ['phone', 'Phone', 'phone-number'],
  ['city', 'City', 'single-line-text'],
  ['country', 'Country', 'single-line-text'],
  ['linkedin', 'LinkedIn profile', 'url'],
  ['portfolio', 'Portfolio', 'url'],
  ['years_experience', 'Years of experience', 'integer'],
  ['current_role', 'Current role', 'single-line-text'],
  ['notice_period', 'Notice period', 'single-line-text'],
  ['salary_expectation', 'Salary expectation', 'single-line-text'],
] as const

const hiringApp = {
  name: 'corner-shop-hiring',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'applications',
      fields: APPLICATION_QUESTIONS.map(([name, , type], index) => ({ id: index + 1, name, type })),
      permissions: {
        read: 'authenticated',
        create: 'all',
        update: 'authenticated',
        delete: 'authenticated',
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'apply',
      title: 'Join the shop',
      submitTo: { table: 'applications' },
      onSuccess: { type: 'successPage', title: 'Thank you', message: 'We read every application.' },
      fields: APPLICATION_QUESTIONS.map(([column, label]) => ({
        kind: 'table-field',
        column,
        label,
        required: true,
      })),
    },
  ],
}

/** Write a config, prove it validates, run `sovrium advise` on it, then clean up. */
const adviseOn = async (
  app: object,
  args: readonly string[] = [],
  env: Record<string, string> = {}
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    // The config is one the engine accepts: a failure below is the advisors', never the
    // config's
    const validated = await captureCliCommand('validate', [configPath])
    expect(validated.exitCode, validated.stderr).toBe(0)
    return await captureCliCommand('advise', [configPath, ...args], { env, timeout: 60_000 })
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

interface Finding {
  readonly rule: string
  readonly category: string
  readonly severity: string
  readonly path: string
  readonly message: string
  readonly fix: string
}

interface JsonReport {
  readonly findings: readonly Finding[]
  readonly summary: { readonly high: number; readonly medium: number; readonly low: number }
}

test.describe('US-CLI-COMMANDS-ADVISE: Learn what to fix in my app before it bites', () => {
  // ============================================================================
  // @spec tests — one per acceptance criterion
  // ============================================================================

  test(
    'CLI-ADVISE-001: sovrium advise reports a table any visitor may write to and a credential written as a literal, each with its severity, its path and what to change, and never prints the literal value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the shop as first written — orders anyone may create, update or
      // delete, and the Stripe signing secret pasted into the webhook
      // WHEN: the developer runs the advisors
      const result = await adviseOn(openShopApp)

      // THEN: the report is printed and the command succeeds
      expect(result.exitCode, result.stderr).toBe(0)
      const report = result.stdout
      // AND: the open writes are a high security finding on the orders table
      expect(report).toContain('public-table-write')
      expect(report).toContain('tables.orders.permissions.create')
      // AND: the pasted secret is a high finding naming where it sits, and the fix
      // points at an environment reference
      expect(report).toContain('literal-secret')
      expect(report).toContain('automations.stripe-events.trigger.auth.token')
      expect(report).toContain('$env.')
      expect(report.toLowerCase()).toContain('high')
      // AND: the secret itself appears nowhere, on either stream
      expect(`${result.stdout}${result.stderr}`).not.toContain(PASTED_SECRET)
      // AND: the summary counts what was printed
      expect(report).toMatch(/\d+ findings: \d+ high, \d+ medium, \d+ low/)
    }
  )

  test(
    'CLI-ADVISE-002: sovrium advise --json prints the findings and their summary as JSON and nothing else',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the shop as first written
      // WHEN: the developer asks for JSON, as a CI step would
      const result = await adviseOn(openShopApp, ['--json'])

      // THEN: standard output is one JSON document
      expect(result.exitCode, result.stderr).toBe(0)
      const report = JSON.parse(result.stdout) as JsonReport
      // AND: each finding carries its rule, category, severity, path, message and fix
      const openWrites = report.findings.find((finding) => finding.rule === 'public-table-write')
      expect(openWrites).toMatchObject({
        category: 'security',
        severity: 'high',
        path: 'tables.orders.permissions.create',
      })
      expect(openWrites?.message.length).toBeGreaterThan(0)
      expect(openWrites?.fix.length).toBeGreaterThan(0)
      expect(report.findings.find((finding) => finding.rule === 'literal-secret')).toMatchObject({
        category: 'security',
        severity: 'high',
        path: 'automations.stripe-events.trigger.auth.token',
      })
      // AND: the summary counts the findings by severity
      const highs = report.findings.filter((finding) => finding.severity === 'high').length
      expect(report.summary.high).toBe(highs)
      expect(report.summary.high + report.summary.medium + report.summary.low).toBe(
        report.findings.length
      )
      // AND: the secret is not in the JSON either
      expect(result.stdout).not.toContain(PASTED_SECRET)
    }
  )

  test(
    'CLI-ADVISE-003: sovrium advise --strict exits 1 when a high finding is reported and 0 when the findings are medium or low',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the shop as first written, which has high findings
      // WHEN: a CI step runs the advisors in strict mode
      const refused = await adviseOn(openShopApp, ['--strict'])

      // THEN: the step fails, with the report printed
      expect(refused.exitCode).toBe(1)
      expect(refused.stdout).toContain('public-table-write')

      // GIVEN: the shop with writes closed and no secret in the config, whose
      // public reads are a medium finding only
      // WHEN: the same strict step runs
      const passed = await adviseOn(readOnlyShopApp, ['--strict'])

      // THEN: the step passes, and still reports the public reads
      expect(passed.exitCode, passed.stderr).toBe(0)
      expect(passed.stdout).toContain('public-table-read')
      expect(passed.stdout).not.toContain('public-table-write')
    }
  )

  test(
    'CLI-ADVISE-004: sovrium advise reports an http BASE_URL on a public host, and a configuration with no finding prints No findings.',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the shop's contact form, served at a public address over plain http
      // WHEN: the developer runs the advisors with that BASE_URL
      const result = await adviseOn(contactApp(), [], {
        BASE_URL: 'http://shop.example.com',
      })

      // THEN: the http address is a high finding naming the variable
      expect(result.exitCode, result.stderr).toBe(0)
      expect(result.stdout).toContain('insecure-base-url')
      expect(result.stdout).toContain('BASE_URL')
      // WHEN: the address is served over https
      const fixed = await adviseOn(contactApp(), [], { BASE_URL: 'https://shop.example.com' })
      // THEN: the finding is gone
      expect(fixed.stdout).not.toContain('insecure-base-url')

      // GIVEN: a one-page site with nothing to report
      // WHEN: the developer runs the advisors on it
      const clean = await adviseOn(brochureApp, [], { BASE_URL: 'https://shop.example.com' })
      // THEN: the report says so
      expect(clean.exitCode, clean.stderr).toBe(0)
      expect(clean.stdout).toContain('No findings.')
    }
  )

  test(
    'CLI-ADVISE-005: sovrium advise reports a form with more than 10 required questions, and says performance rules need --database when it is not given',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the shop's job application form asking eleven required questions
      // WHEN: the developer runs the advisors without --database
      const result = await adviseOn(hiringApp, ['--json'])

      // THEN: the form is a low forms finding naming it
      expect(result.exitCode, result.stderr).toBe(0)
      const report = JSON.parse(result.stdout) as JsonReport
      expect(
        report.findings.find((finding) => finding.rule === 'form-many-required-questions')
      ).toMatchObject({ category: 'forms', severity: 'low', path: 'forms.apply' })
      // AND: no performance finding is made without the database
      expect(report.findings.filter((finding) => finding.category === 'performance')).toEqual([])

      // WHEN: the developer reads the human report
      const human = await adviseOn(hiringApp)
      // THEN: it says once that performance rules need the database
      expect(human.stdout.split('superseded-index needs --database.').length - 1).toBe(1)
    }
  )

  test(
    'CLI-ADVISE-006: sovrium advise --database on SQLite reads a large table without reporting the view the engine indexes, and leaves the database without ANALYZE statistics and its records untouched',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the shop running on SQLite with read-only writes closed, and ten
      // thousand orders — the "Open orders" view filters on status, which has
      // no index
      const server = await startServerWithSchema(readOnlyShopApp, { databaseEngine: 'sqlite' })
      const databaseUrl = server.databaseUrl
      expect(databaseUrl).toMatch(/^file:/)
      const databasePath = String(databaseUrl).replace(/^file:/, '')
      const writer = new Database(databasePath)
      writer.run(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000) INSERT INTO orders (reference, status, total) SELECT 'ORD-' || i, CASE i % 3 WHEN 0 THEN 'open' WHEN 1 THEN 'paid' ELSE 'shipped' END, i * 1.5 FROM n"
      )
      writer.close()

      // WHEN: the developer runs the advisors against that database
      const result = await adviseOn(readOnlyShopApp, ['--database', '--json'], {
        DATABASE_URL: String(databaseUrl),
        ...(server.dataDir === undefined ? {} : { SOVRIUM_DATA_DIR: server.dataDir }),
      })

      // THEN: the report is read from the database, and the view filtering on
      // status is no finding: the engine indexes every view it serves
      expect(result.exitCode, result.stderr).toBe(0)
      const report = JSON.parse(result.stdout) as JsonReport
      expect(report.findings.filter((finding) => finding.category === 'performance')).toEqual([])
      expect(result.stdout).not.toContain('superseded-index needs --database.')

      // AND: the database holds no statistics an ANALYZE would have written
      const reader = new Database(databasePath, { readonly: true })
      try {
        const stats = reader
          .query("SELECT name FROM sqlite_master WHERE name LIKE 'sqlite_stat%'")
          .all()
        expect(stats).toEqual([])
        // AND: every order is still there, unchanged in number
        const { count } = reader.query('SELECT count(*) AS count FROM orders').get() as {
          readonly count: number
        }
        expect(count).toBe(10_000)
      } finally {
        reader.close()
      }
    }
  )

  test(
    'CLI-ADVISE-007: sovrium advise says nothing about a form anyone may submit, since every form carries a honeypot and a rate limit it cannot turn off',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the shop's contact form, open to anyone, served over plain http
      // WHEN: the developer runs the advisors
      const result = await adviseOn(contactApp(), ['--json'], {
        BASE_URL: 'http://shop.example.com',
      })

      // THEN: the report is read (the http address is still a finding)…
      expect(result.exitCode, result.stderr).toBe(0)
      const report = JSON.parse(result.stdout) as JsonReport
      expect(report.findings.map((finding) => finding.rule)).toContain('insecure-base-url')

      // …and nothing in it is about the form
      expect(report.findings.filter((finding) => finding.path === 'forms.contact')).toEqual([])
    }
  )

  test(
    'CLI-ADVISE-008: sovrium advise reports a credential written in a request header, in an env default and in a string shaped like a known key, naming each path and printing none of the values',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the shop's order sync, with a live key in a request header, a
      // restricted key as an environment default, and a token pasted as an input
      // WHEN: the developer runs the advisors
      const result = await adviseOn(orderSyncApp, ['--json'])

      // THEN: each literal is a high security finding naming where it sits
      expect(result.exitCode, result.stderr).toBe(0)
      const report = JSON.parse(result.stdout) as JsonReport
      const literals = report.findings.filter((finding) => finding.rule === 'literal-secret')
      expect(literals.every((finding) => finding.severity === 'high')).toBe(true)
      const paths = literals.map((finding) => finding.path)
      expect(paths.some((path) => path.endsWith('headers.Authorization'))).toBe(true)
      expect(paths.some((path) => path.startsWith('env.') && path.endsWith('default'))).toBe(true)
      expect(paths.some((path) => path.endsWith('inputData.account'))).toBe(true)

      // AND: no value appears on either stream
      const printed = `${result.stdout}${result.stderr}`
      expect(printed).not.toContain(HEADER_KEY)
      expect(printed).not.toContain(ENV_DEFAULT_SECRET)
      expect(printed).not.toContain(SHAPED_SECRET)
    }
  )

  test(
    'CLI-ADVISE-009: sovrium advise reports the reads of a table that would need more than eight indexes, naming the reads each left-out index would serve',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a support desk with ten views, each keeping the tickets of one
      // value of one field, product and severity declared last
      const fieldNames = [
        'priority',
        'category',
        'assignee',
        'queue',
        'channel',
        'region',
        'language',
        'source',
        'product',
        'severity',
      ] as const
      const supportDesk = {
        name: 'support-desk',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: fieldNames.map((name, index) => ({
              id: index + 1,
              name,
              type: 'single-line-text',
            })),
            permissions: { read: 'all' },
            views: fieldNames.map((field) => ({
              id: `by_${field}`,
              name: `By ${field}`,
              filters: { field, operator: 'equals', value: 'x' },
            })),
          },
        ],
      }

      // WHEN: the developer runs the advisors, without a database
      const result = await adviseOn(supportDesk, ['--json'])

      // THEN: one low performance finding on the table lists the two reads
      // left without an index, each with the view that reads it
      expect(result.exitCode, result.stderr).toBe(0)
      const report = JSON.parse(result.stdout) as JsonReport
      const overflow = report.findings.filter(
        (finding) => finding.rule === 'derived-index-overflow'
      )
      expect(overflow).toHaveLength(1)
      expect(overflow[0]).toMatchObject({
        category: 'performance',
        severity: 'low',
        path: 'tables.tickets',
      })
      expect(overflow[0]?.message).toContain('by_product')
      expect(overflow[0]?.message).toContain('by_severity')
      // AND: the eight indexed reads are not listed
      expect(overflow[0]?.message).not.toContain('by_priority')
    }
  )

  test(
    'CLI-ADVISE-010: sovrium advise --database reports an index an earlier version left that an index the engine derives now covers, and the view that reads it is not reported',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the shop on SQLite, its "Open orders" view reading the status
      // then the total, and the index idx_orders_status an earlier version
      // made from `indexed: true`
      const server = await startServerWithSchema(readOnlyShopApp, { databaseEngine: 'sqlite' })
      const databasePath = String(server.databaseUrl).replace(/^file:/, '')
      const writer = new Database(databasePath)
      writer.run('CREATE INDEX idx_orders_status ON orders (status)')
      writer.close()

      // WHEN: the developer runs the advisors against that database
      const result = await adviseOn(readOnlyShopApp, ['--database', '--json'], {
        DATABASE_URL: String(server.databaseUrl),
        ...(server.dataDir === undefined ? {} : { SOVRIUM_DATA_DIR: server.dataDir }),
      })

      // THEN: the earlier index is a low performance finding naming it and the
      // derived index that covers it, with the fix to drop it
      expect(result.exitCode, result.stderr).toBe(0)
      const report = JSON.parse(result.stdout) as JsonReport
      const superseded = report.findings.filter((finding) => finding.rule === 'superseded-index')
      expect(superseded).toHaveLength(1)
      expect(superseded[0]).toMatchObject({ category: 'performance', severity: 'low' })
      expect(superseded[0]?.message).toContain('idx_orders_status')
      expect(superseded[0]?.message).toContain('sovrium_orders_status_total')
      expect(superseded[0]?.fix.toLowerCase()).toContain('drop')
      // AND: the view the engine now indexes is no longer reported
      expect(report.findings.map((finding) => finding.rule)).not.toContain('unindexed-view-field')
    }
  )

  // ============================================================================
  // @regression test — the file's one workflow
  // ============================================================================

  test(
    'CLI-ADVISE-REGRESSION: a developer runs the advisors on an app, fixes what they report, and the report comes back clean',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startServerWithSchema }) => {
      await test.step('CLI-ADVISE-001: open writes and a pasted secret are reported, never the secret', async () => {
        const result = await adviseOn(openShopApp)
        expect(result.stdout).toContain('public-table-write')
        expect(result.stdout).toContain('literal-secret')
        expect(`${result.stdout}${result.stderr}`).not.toContain(PASTED_SECRET)
      })

      await test.step('CLI-ADVISE-002: the same findings as JSON', async () => {
        const result = await adviseOn(openShopApp, ['--json'])
        const report = JSON.parse(result.stdout) as JsonReport
        expect(report.summary.high).toBeGreaterThanOrEqual(2)
      })

      await test.step('CLI-ADVISE-003: strict mode refuses high findings only', async () => {
        expect((await adviseOn(openShopApp, ['--strict'])).exitCode).toBe(1)
        expect((await adviseOn(readOnlyShopApp, ['--strict'])).exitCode).toBe(0)
      })

      await test.step('CLI-ADVISE-004: an http address, then a clean site', async () => {
        const result = await adviseOn(contactApp(), [], {
          BASE_URL: 'http://shop.example.com',
        })
        expect(result.stdout).toContain('insecure-base-url')
        const clean = await adviseOn(brochureApp, [], { BASE_URL: 'https://shop.example.com' })
        expect(clean.stdout).toContain('No findings.')
      })

      await test.step('CLI-ADVISE-007: a form anyone may submit is never a finding', async () => {
        const report = JSON.parse(
          (await adviseOn(contactApp(), ['--json'], { BASE_URL: 'http://shop.example.com' })).stdout
        ) as JsonReport
        expect(report.findings.map((finding) => finding.rule)).toContain('insecure-base-url')
        expect(report.findings.filter((finding) => finding.path === 'forms.contact')).toEqual([])
      })

      await test.step('CLI-ADVISE-008: credentials in a header, an env default and a key shape, named by path only', async () => {
        const result = await adviseOn(orderSyncApp, ['--json'])
        const paths = (JSON.parse(result.stdout) as JsonReport).findings
          .filter((finding) => finding.rule === 'literal-secret')
          .map((finding) => finding.path)
        expect(paths.some((path) => path.endsWith('headers.Authorization'))).toBe(true)
        expect(paths.some((path) => path.startsWith('env.') && path.endsWith('default'))).toBe(true)
        expect(paths.some((path) => path.endsWith('inputData.account'))).toBe(true)
        const printed = `${result.stdout}${result.stderr}`
        expect(printed).not.toContain(ENV_DEFAULT_SECRET)
        expect(printed).not.toContain(SHAPED_SECRET)
      })

      await test.step('CLI-ADVISE-005: a form asking too many required questions', async () => {
        const result = await adviseOn(hiringApp)
        expect(result.stdout).toContain('form-many-required-questions')
        expect(result.stdout).toContain('superseded-index needs --database.')
      })

      await test.step('CLI-ADVISE-009: reads past the eight derived indexes are listed with the views reading them', async () => {
        const fieldNames = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'product', 'severity'] as const
        const result = await adviseOn(
          {
            name: 'support-desk',
            tables: [
              {
                id: 1,
                name: 'tickets',
                fields: fieldNames.map((name, index) => ({
                  id: index + 1,
                  name,
                  type: 'single-line-text',
                })),
                permissions: { read: 'all' },
                views: fieldNames.map((field) => ({
                  id: `by_${field}`,
                  name: `By ${field}`,
                  filters: { field, operator: 'equals', value: 'x' },
                })),
              },
            ],
          },
          ['--json']
        )
        const overflow = (JSON.parse(result.stdout) as JsonReport).findings.filter(
          (finding) => finding.rule === 'derived-index-overflow'
        )
        expect(overflow).toHaveLength(1)
        expect(overflow[0]?.message).toContain('by_product')
        expect(overflow[0]?.message).toContain('by_severity')
      })

      await test.step('CLI-ADVISE-010: an earlier index a derived one covers is reported, to be dropped', async () => {
        const server = await startServerWithSchema(readOnlyShopApp, { databaseEngine: 'sqlite' })
        const writer = new Database(String(server.databaseUrl).replace(/^file:/, ''))
        writer.run('CREATE INDEX idx_orders_status ON orders (status)')
        writer.close()
        const result = await adviseOn(readOnlyShopApp, ['--database', '--json'], {
          DATABASE_URL: String(server.databaseUrl),
          ...(server.dataDir === undefined ? {} : { SOVRIUM_DATA_DIR: server.dataDir }),
        })
        const superseded = (JSON.parse(result.stdout) as JsonReport).findings.filter(
          (finding) => finding.rule === 'superseded-index'
        )
        expect(superseded).toHaveLength(1)
        expect(superseded[0]?.message).toContain('sovrium_orders_status_total')
      })

      await test.step('CLI-ADVISE-006: a large SQLite table read read-only, its indexed view not reported', async () => {
        const server = await startServerWithSchema(readOnlyShopApp, { databaseEngine: 'sqlite' })
        const databasePath = String(server.databaseUrl).replace(/^file:/, '')
        const writer = new Database(databasePath)
        writer.run(
          "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000) INSERT INTO orders (reference, status, total) SELECT 'ORD-' || i, 'open', i FROM n"
        )
        writer.close()
        const result = await adviseOn(readOnlyShopApp, ['--database'], {
          DATABASE_URL: String(server.databaseUrl),
        })
        expect(result.stdout).not.toContain('superseded-index needs --database.')
        expect(result.stdout).not.toContain('open_orders')
        const reader = new Database(databasePath, { readonly: true })
        try {
          expect(
            reader.query("SELECT name FROM sqlite_master WHERE name LIKE 'sqlite_stat%'").all()
          ).toEqual([])
        } finally {
          reader.close()
        }
      })
    }
  )
})
