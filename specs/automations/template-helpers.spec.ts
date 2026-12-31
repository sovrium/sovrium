/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Template Formatting Helpers
 *
 * User Story: US-AUTOMATIONS-TEMPLATE-HELPERS
 *
 * Template helpers allow formatting and transforming data directly in automation
 * templates using {{helperName arg1 arg2}} syntax. Categories: text, number,
 * date, extraction, collection, logic, encoding, type coercion.
 */

// `{{regex}}` / `{{matchAll}}` compile the pattern they are given. A pattern
// with nested quantifiers such as `(a+)+$` backtracks exponentially on
// `aaaa…!`, and the match runs synchronously on the server's only thread. So
// the pattern argument must be a quoted string written in the config: a
// pattern that reaches the helper from data — a trigger field, a step output,
// a variable, a subexpression — is refused, and the expression is kept as its
// own source text, the shape an unknown helper already renders. A pattern the
// author wrote is compiled as written.

/** A pattern taken from the trigger, applied to trigger text. */
const EVIL_FROM_DATA = '{{regex trigger.data.body.text trigger.data.body.pattern}}'
/** A harmless pattern taken from the trigger: it WOULD match, so a refusal is not a no-match. */
const HARMLESS_FROM_DATA = '{{regex trigger.data.body.ref trigger.data.body.refPattern}}'
/** A `matchAll` whose pattern is built from data through a subexpression. */
const LISTED_FROM_DATA =
  '{{join (matchAll trigger.data.body.tagText (concat trigger.data.body.tagPrefix "-\\d+")) ","}}'
/** A helper that does not exist: the shape a refusal must share. */
const UNKNOWN_HELPER = '{{nosuchHelper trigger.data.body.ref}}'
/** An authored pattern the matcher reads, whose search of a long run of `a` passes the step budget. */
const AUTHORED_BUDGETED = '{{regex trigger.data.body.text "a{200}X|b"}}'

/** An authored pattern the matcher does not read: a look-ahead. */
const AUTHORED_UNREAD = '{{regex trigger.data.body.text "(?=X)a|b"}}'

/** Automations that apply caller-supplied and authored patterns to caller text. */
const REGEX_FROM_DATA_APP = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'regex_results',
      fields: [
        { id: 1, name: 'evil', type: 'single-line-text' as const },
        { id: 2, name: 'control', type: 'single-line-text' as const },
        { id: 3, name: 'harmless', type: 'single-line-text' as const },
        { id: 4, name: 'listed', type: 'single-line-text' as const },
        { id: 5, name: 'listed_control', type: 'single-line-text' as const },
        { id: 6, name: 'unknown', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'cap_results',
      fields: [
        { id: 1, name: 'budgeted', type: 'single-line-text' as const },
        { id: 2, name: 'unread', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  automations: [
    {
      name: 'regex-from-data',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'match',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'regex_results',
            data: {
              evil: EVIL_FROM_DATA,
              control: '{{regex trigger.data.body.ref "INV-\\d{4}-(\\d+)"}}',
              harmless: HARMLESS_FROM_DATA,
              listed: LISTED_FROM_DATA,
              listed_control: '{{join (matchAll trigger.data.body.tagText "TAG-\\d+") ","}}',
              unknown: UNKNOWN_HELPER,
            },
          },
        },
      ],
    },
    {
      name: 'authored-cap',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'match',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'cap_results',
            data: { budgeted: AUTHORED_BUDGETED, unread: AUTHORED_UNREAD },
          },
        },
      ],
    },
  ],
}

/** The fields of the newest record of a table: one app serves every step of the rollup. */
const latestFields = async (
  request: APIRequestContext,
  table: string
): Promise<Record<string, string | undefined>> => {
  const body = await (await request.get(`/api/tables/${table}/records`)).json()
  const records = body.records as readonly { id: number | string; fields: Record<string, string> }[]
  const newest = [...records].sort((a, b) => Number(b.id) - Number(a.id))[0]
  return newest?.fields ?? {}
}

/** The caller's payload: a pattern of its own beside the text it applies to. */
const regexPayload = (text: string) => ({
  text,
  pattern: '(a+)+$',
  ref: 'INV-2026-0042',
  refPattern: 'INV-\\d{4}-(\\d+)',
  tagText: 'TAG-1 and TAG-22, not TAX-3',
  tagPrefix: 'TAG',
})

/**
 * The bound a run with a pathological pattern must finish within.
 *
 * A spec margin, not a product figure: the manual promises no wall-clock time. Each measurement
 * below is a whole webhook round trip — the request, the automation run, the record it creates —
 * so most of it is overhead that scales with the machine's load. What the bound must rule out is
 * a run that never ends — `(a+)+$` against 5000 `a`s and a `!` is on the order of 2^5000 steps
 * for a backtracking engine — so fifteen seconds still separates "finished" from "wedged" by any
 * margin while leaving a loaded runner room for its own latency.
 */
const EVIL_REGEX_BOUND_MS = 15_000

/** Send `(a+)+$` against `aaaa…!`, probe the server meanwhile, assert the bound. */
const expectEvilRegexBounded = async (request: APIRequestContext): Promise<void> => {
  const started = Date.now()
  const evil = request.post('/api/automations/regex-from-data/webhook', {
    data: regexPayload(`${'a'.repeat(5000)}!`),
  })
  await new Promise((resolve) => setTimeout(resolve, 50))
  const probeStarted = Date.now()
  const health = await request.get('/api/health')
  const probeMs = Date.now() - probeStarted
  const res = await evil
  const runMs = Date.now() - started
  test.info().annotations.push({
    type: 'measured',
    description: `evil run ${runMs} ms, concurrent /api/health ${probeMs} ms`,
  })
  expect(res.ok()).toBeTruthy()
  expect(health.ok()).toBeTruthy()
  expect(runMs).toBeLessThan(EVIL_REGEX_BOUND_MS)
  expect((await latestFields(request, 'regex_results')).control).toBe('0042')
}

/** A pattern from data is refused like an unknown helper; an authored one still matches. */
const expectPatternFromDataRefused = async (request: APIRequestContext): Promise<void> => {
  const res = await request.post('/api/automations/regex-from-data/webhook', {
    data: regexPayload('aaa!'),
  })
  expect(res.ok()).toBeTruthy()
  const fields = await latestFields(request, 'regex_results')
  // An unknown helper keeps its expression as source text: the shape a refusal shares.
  expect(fields.unknown).toBe(UNKNOWN_HELPER)
  expect(fields.harmless).toBe(HARMLESS_FROM_DATA)
  expect(fields.evil).toBe(EVIL_FROM_DATA)
  expect(fields.listed).toBe(LISTED_FROM_DATA)
  expect(fields.control).toBe('0042')
  expect(fields.listed_control).toBe('TAG-1,TAG-22')
}

/** The same authored pattern finds `b` on short text and renders nothing past the limit. */
const expectAuthoredCapRendersNoMatch = async (request: APIRequestContext): Promise<void> => {
  const short = await request.post('/api/automations/authored-cap/webhook', {
    data: { text: 'aaXb' },
  })
  expect(short.ok()).toBeTruthy()
  const shortFound = await latestFields(request, 'cap_results')
  expect(shortFound['budgeted']).toBe('b')
  expect(shortFound['unread'] ?? '').toBe('')
  const started = Date.now()
  const long = await request.post('/api/automations/authored-cap/webhook', {
    data: { text: `${'a'.repeat(30_000)}Xb` },
  })
  const runMs = Date.now() - started
  test.info().annotations.push({ type: 'measured', description: `capped run ${runMs} ms` })
  expect(long.ok()).toBeTruthy()
  expect(runMs).toBeLessThan(EVIL_REGEX_BOUND_MS)
  const longFound = await latestFields(request, 'cap_results')
  expect(longFound['budgeted'] ?? '').toBe('')
  expect(longFound['unread'] ?? '').toBe('')
}

test.describe('US-AUTOMATIONS-TEMPLATE-HELPERS: Template Formatting Helpers', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-001: text helpers (uppercase, lowercase, capitalize, trim) transform strings',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that applies text transformations via template helpers
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'text_results',
            fields: [
              { id: 1, name: 'upper', type: 'single-line-text' },
              { id: 2, name: 'lower', type: 'single-line-text' },
              { id: 3, name: 'capitalized', type: 'single-line-text' },
              { id: 4, name: 'trimmed', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'text-transform',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'transform',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'text_results',
                  data: {
                    upper: '{{uppercase trigger.data.body.name}}',
                    lower: '{{lowercase trigger.data.body.name}}',
                    capitalized: '{{capitalize trigger.data.body.name}}',
                    trimmed: '{{trim trigger.data.body.padded}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with text data
      const res = await request.post('/api/automations/text-transform/webhook', {
        data: { name: 'hello World', padded: '  spaced  ' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: Text helpers produce correct transformations
      const resultRes = await request.get('/api/tables/text_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.upper).toBe('HELLO WORLD')
      expect(results.records[0].fields.lower).toBe('hello world')
      expect(results.records[0].fields.capitalized).toBe('Hello World')
      expect(results.records[0].fields.trimmed).toBe('spaced')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-002: case helpers (titleCase, camelCase, snakeCase, kebabCase)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that transforms incoming text using kebabCase, snakeCase, and camelCase helpers
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'case_results',
            fields: [
              { id: 1, name: 'kebab', type: 'single-line-text' },
              { id: 2, name: 'snake', type: 'single-line-text' },
              { id: 3, name: 'camel', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'case-transform',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'transform',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'case_results',
                  data: {
                    kebab: '{{kebabCase trigger.data.body.text}}',
                    snake: '{{snakeCase trigger.data.body.text}}',
                    camel: '{{camelCase trigger.data.body.text}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends "Hello World Example" to the case-transform automation
      const res = await request.post('/api/automations/case-transform/webhook', {
        data: { text: 'Hello World Example' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: Each case helper produces the correct transformation
      const resultRes = await request.get('/api/tables/case_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.kebab).toBe('hello-world-example')
      expect(results.records[0].fields.snake).toBe('hello_world_example')
      expect(results.records[0].fields.camel).toBe('helloWorldExample')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-003: string manipulation (replace, truncate, split, substring)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using replace and truncate template helpers on incoming webhook data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'string_results',
            fields: [
              { id: 1, name: 'replaced', type: 'single-line-text' },
              { id: 2, name: 'truncated', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'string-manipulate',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'manipulate',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'string_results',
                  data: {
                    replaced: '{{replace trigger.data.body.text "world" "universe"}}',
                    truncated: '{{truncate trigger.data.body.long 20 "..."}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends text containing "hello world" and a long description
      const res = await request.post('/api/automations/string-manipulate/webhook', {
        data: {
          text: 'hello world',
          long: 'This is a very long description that should be truncated',
        },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: The replace helper substitutes "world" with "universe" and truncate limits to 20 chars
      const resultRes = await request.get('/api/tables/string_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.replaced).toBe('hello universe')
      expect(results.records[0].fields.truncated).toBe('This is a very long ...')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-004: HTML helpers (slugify, stripHtml, escapeHtml)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using slugify and stripHtml helpers to process blog post data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'html_results',
            fields: [
              { id: 1, name: 'slug', type: 'single-line-text' },
              { id: 2, name: 'stripped', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'html-helpers',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'process',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'html_results',
                  data: {
                    slug: '{{slugify trigger.data.body.title}}',
                    stripped: '{{stripHtml trigger.data.body.html}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends a blog title with punctuation and an HTML string
      const res = await request.post('/api/automations/html-helpers/webhook', {
        data: { title: 'My Blog Post Title!', html: '<h1>Hello</h1><p>World</p>' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: slugify produces a URL-safe slug and stripHtml removes all HTML tags
      const resultRes = await request.get('/api/tables/html_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.slug).toBe('my-blog-post-title')
      expect(results.records[0].fields.stripped).toBe('HelloWorld')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-005: number arithmetic (add, subtract, multiply, divide, modulo)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using add and multiply template helpers on numeric webhook data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'math_results',
            fields: [
              { id: 1, name: 'sum', type: 'single-line-text' },
              { id: 2, name: 'product', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'math-ops',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'compute',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'math_results',
                  data: {
                    sum: '{{add trigger.data.body.a trigger.data.body.b}}',
                    product: '{{multiply trigger.data.body.a trigger.data.body.b}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends numbers a=7 and b=3 for arithmetic computation
      const res = await request.post('/api/automations/math-ops/webhook', {
        data: { a: 7, b: 3 },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: add produces 10 and multiply produces 21
      const resultRes = await request.get('/api/tables/math_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.sum).toBe('10')
      expect(results.records[0].fields.product).toBe('21')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-006: number formatting (round, ceil, floor, toFixed, formatCurrency)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using round and formatCurrency helpers to format numeric values
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'format_results',
            fields: [
              { id: 1, name: 'rounded', type: 'single-line-text' },
              { id: 2, name: 'currency', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'number-format',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'format',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'format_results',
                  data: {
                    rounded: '{{round trigger.data.body.price 2}}',
                    currency: '{{formatCurrency trigger.data.body.total "USD"}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends price=19.9876 and total=99.5
      const res = await request.post('/api/automations/number-format/webhook', {
        data: { price: 19.9876, total: 99.5 },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: round produces "19.99" and formatCurrency formats as USD with two decimals
      const resultRes = await request.get('/api/tables/format_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.rounded).toBe('19.99')
      expect(results.records[0].fields.currency).toContain('99.50')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-007: date formatting (formatDate with YYYY-MM-DD tokens)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using formatDate helper to convert ISO timestamps to YYYY-MM-DD format
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'date_results',
            fields: [{ id: 1, name: 'formatted', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'date-format',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'format',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'date_results',
                  data: {
                    formatted: '{{formatDate trigger.data.body.date "YYYY-MM-DD"}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends an ISO 8601 timestamp "2025-06-15T14:30:00Z"
      const res = await request.post('/api/automations/date-format/webhook', {
        data: { date: '2025-06-15T14:30:00Z' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: formatDate extracts only the date portion "2025-06-15"
      const resultRes = await request.get('/api/tables/date_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.formatted).toBe('2025-06-15')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-008: date manipulation (addDays, subtractDays, dateDiff)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using addDays helper to calculate a deadline 30 days after a start date
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'date_math',
            fields: [{ id: 1, name: 'deadline', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'date-calc',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'calc',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'date_math',
                  data: {
                    deadline: '{{formatDate (addDays trigger.data.body.start 30) "YYYY-MM-DD"}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends a start date of January 1st 2025
      const res = await request.post('/api/automations/date-calc/webhook', {
        data: { start: '2025-01-01T00:00:00Z' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: addDays(30) produces January 31st 2025 formatted as YYYY-MM-DD
      const resultRes = await request.get('/api/tables/date_math/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.deadline).toBe('2025-01-31')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-009: date utilities (now, today, startOf, endOf)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation recording the two clock helpers ({{now}}, {{today}}) alongside the
      // two boundary helpers ({{startOf}}, {{endOf}}) applied to a known instant.
      // There is deliberately no `toTimezone` helper: an instant carries no zone, so the zone
      // belongs on the call that renders or truncates it — `formatDate` and the boundary
      // helpers each take an optional trailing timezone, exercised here as "UTC".
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'date_utils',
            fields: [
              { id: 1, name: 'now_value', type: 'single-line-text' },
              { id: 2, name: 'today_value', type: 'single-line-text' },
              { id: 3, name: 'month_start', type: 'single-line-text' },
              { id: 4, name: 'day_end', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'date-utils',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'logDate',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'date_utils',
                  data: {
                    now_value: '{{now}}',
                    today_value: '{{today}}',
                    month_start: '{{startOf trigger.data.body.at "month" "UTC"}}',
                    day_end: '{{endOf trigger.data.body.at "day" "UTC"}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers the automation with a mid-month, mid-day instant
      const res = await request.post('/api/automations/date-utils/webhook', {
        data: { at: '2025-03-15T13:45:30Z' },
      })
      expect(res.ok()).toBeTruthy()

      const resultRes = await request.get('/api/tables/date_utils/records')
      const results = await resultRes.json()
      const fields = results.records[0].fields

      // THEN: {{now}} is a full ISO 8601 instant and {{today}} its calendar-date counterpart
      expect(fields['now_value']).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      // (Deliberately not asserting now_value startsWith today_value: the two helpers take
      // separate clock reads, so that holds except across a UTC midnight tick.)
      expect(fields['today_value']).toMatch(/^\d{4}-\d{2}-\d{2}$/)

      // THEN: the boundary helpers truncate and extend the supplied instant, not the clock
      expect(fields['month_start']).toBe('2025-03-01T00:00:00.000Z')
      expect(fields['day_end']).toBe('2025-03-15T23:59:59.999Z')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-010: data extraction (extractEmail, extractUrl, extractNumber)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using extractEmail helper to parse email addresses from free-text messages
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'extract_results',
            fields: [{ id: 1, name: 'email', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'data-extract',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'extract',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'extract_results',
                  data: { email: '{{extractEmail trigger.data.body.message}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends a message containing "alice@example.com" embedded in text
      const res = await request.post('/api/automations/data-extract/webhook', {
        data: { message: 'Please contact alice@example.com for details' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: extractEmail isolates and stores the email address "alice@example.com"
      const resultRes = await request.get('/api/tables/extract_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.email).toBe('alice@example.com')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-011: URL extraction (extractDomain, extractPath)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using extractDomain helper to parse a domain from a full URL
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'url_results',
            fields: [{ id: 1, name: 'domain', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'url-extract',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'extract',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'url_results',
                  data: { domain: '{{extractDomain trigger.data.body.url}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends a full URL "https://api.example.com/v2/users?page=1"
      const res = await request.post('/api/automations/url-extract/webhook', {
        data: { url: 'https://api.example.com/v2/users?page=1' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: extractDomain isolates "api.example.com" from the URL
      const resultRes = await request.get('/api/tables/url_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.domain).toBe('api.example.com')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-012: collection access (first, last, at, length, keys, values)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using first and length helpers on an array of items
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'collection_results',
            fields: [
              { id: 1, name: 'first_item', type: 'single-line-text' },
              { id: 2, name: 'count', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'collection-access',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'access',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'collection_results',
                  data: {
                    first_item: '{{first trigger.data.body.items}}',
                    count: '{{length trigger.data.body.items}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends an array ["apple", "banana", "cherry"]
      const res = await request.post('/api/automations/collection-access/webhook', {
        data: { items: ['apple', 'banana', 'cherry'] },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: first returns "apple" and length returns "3"
      const resultRes = await request.get('/api/tables/collection_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields['first_item']).toBe('apple')
      expect(results.records[0].fields.count).toBe('3')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-013: collection manipulation (join, slice, pick, omit, unique)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using the join helper to concatenate array items with a comma separator
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'join_results',
            fields: [{ id: 1, name: 'joined', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'collection-join',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'join',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'join_results',
                  data: { joined: '{{join trigger.data.body.tags ", "}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends an array of tags ["react", "typescript", "bun"]
      const res = await request.post('/api/automations/collection-join/webhook', {
        data: { tags: ['react', 'typescript', 'bun'] },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: join produces "react, typescript, bun" with comma-space separator
      const resultRes = await request.get('/api/tables/join_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.joined).toBe('react, typescript, bun')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-014: logic conditional (if, default, coalesce, switch)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using conditional if/gt and default helpers with numeric threshold logic
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'logic_results',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              { id: 2, name: 'fallback', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'logic-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'logic',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'logic_results',
                  data: {
                    label: '{{if (gt trigger.data.body.total 100) "Premium" "Standard"}}',
                    fallback: '{{default trigger.data.body.name "Anonymous"}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends total=250 with no name field
      const res = await request.post('/api/automations/logic-test/webhook', {
        data: { total: 250 },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: if/gt resolves to "Premium" (250 > 100) and default fills "Anonymous" for missing name
      const resultRes = await request.get('/api/tables/logic_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.label).toBe('Premium')
      expect(results.records[0].fields.fallback).toBe('Anonymous')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-015: logic comparison (eq, ne, gt, gte, lt, lte, and, or, not)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using nested and/gt/lt comparisons to classify age into "working-age" or "other"
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'compare_results',
            fields: [{ id: 1, name: 'result', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'comparison-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'compare',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'compare_results',
                  data: {
                    result:
                      '{{if (and (gt trigger.data.body.age 18) (lt trigger.data.body.age 65)) "working-age" "other"}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends age=30 (between 18 and 65)
      const res = await request.post('/api/automations/comparison-test/webhook', {
        data: { age: 30 },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: The combined and/gt/lt condition evaluates to "working-age"
      const resultRes = await request.get('/api/tables/compare_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.result).toBe('working-age')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-016: encoding (base64Encode, base64Decode, encodeUri, decodeUri)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using base64Encode helper to encode incoming text
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'encode_results',
            fields: [{ id: 1, name: 'encoded', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'encoding-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'encode',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'encode_results',
                  data: { encoded: '{{base64Encode trigger.data.body.text}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends "Hello, World!" for base64 encoding
      const res = await request.post('/api/automations/encoding-test/webhook', {
        data: { text: 'Hello, World!' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: base64Encode produces the correct Base64 representation
      const resultRes = await request.get('/api/tables/encode_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.encoded).toBe(
        Buffer.from('Hello, World!').toString('base64')
      )
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-017: hashing (md5, sha256)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using sha256 helper to hash incoming payload text
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'hash_results',
            fields: [{ id: 1, name: 'hash', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'hash-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'computeHash',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'hash_results',
                  data: { hash: '{{sha256 trigger.data.body.payload}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends payload "test-input" for SHA-256 hashing
      const res = await request.post('/api/automations/hash-test/webhook', {
        data: { payload: 'test-input' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: sha256 produces a valid 64-character hexadecimal hash string
      const resultRes = await request.get('/api/tables/hash_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.hash).toMatch(/^[a-f0-9]{64}$/)
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-018: type coercion (json, number, boolean, string, typeof)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation using json and typeof helpers to serialize data and inspect types
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'type_results',
            fields: [
              { id: 1, name: 'as_json', type: 'long-text' },
              { id: 2, name: 'type_check', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'type-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'coerce',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'type_results',
                  data: {
                    as_json: '{{json trigger.data.body}}',
                    type_check: '{{typeof trigger.data.body.count}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends an object with count=42 and label="test"
      const res = await request.post('/api/automations/type-test/webhook', {
        data: { count: 42, label: 'test' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: json serializes the body and typeof identifies count as "number"
      const resultRes = await request.get('/api/tables/type_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields['as_json']).toContain('"count":42')
      expect(results.records[0].fields['type_check']).toBe('number')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-019: nested helpers compose correctly: {{uppercase (trim step.text)}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation composing nested helpers: uppercase(trim(text)) to trim then uppercase
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'nested_results',
            fields: [{ id: 1, name: 'composed', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'nested-helpers',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'compose',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'nested_results',
                  data: {
                    composed: '{{uppercase (trim trigger.data.body.text)}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook sends text with leading and trailing spaces "  hello world  "
      const res = await request.post('/api/automations/nested-helpers/webhook', {
        data: { text: '  hello world  ' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: trim removes whitespace, then uppercase produces "HELLO WORLD"
      const resultRes = await request.get('/api/tables/nested_results/records')
      const results = await resultRes.json()
      expect(results.records[0].fields.composed).toBe('HELLO WORLD')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-020: {{now}} returns current ISO timestamp',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that records the {{now}} timestamp when triggered via webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'now_results',
            fields: [{ id: 1, name: 'timestamp', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'now-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'logNow',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'now_results',
                  data: { timestamp: '{{now}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered and the {{now}} timestamp is captured between two reference times
      const beforeTime = new Date().toISOString()
      const res = await request.post('/api/automations/now-test/webhook', { data: {} })
      expect(res.ok()).toBeTruthy()
      const afterTime = new Date().toISOString()

      // THEN: The recorded timestamp falls between the before and after reference times
      const resultRes = await request.get('/api/tables/now_results/records')
      const results = await resultRes.json()
      const timestamp = results.records[0].fields.timestamp
      expect(timestamp >= beforeTime).toBeTruthy()
      expect(timestamp <= afterTime).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-021: a pathological regex pattern taken from trigger data finishes within a bound while the server keeps answering',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an automation that applies a caller-supplied pattern to caller text
      await startServerWithSchema(REGEX_FROM_DATA_APP)

      // WHEN: the caller sends a catastrophic-backtracking pattern and input,
      // and a second request arrives while it runs
      // THEN: the run finished within the bound, the server kept answering,
      // and the pattern the author wrote still matched
      await expectEvilRegexBounded(request)
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-022: a regex pattern taken from data is refused and kept as its source text, as an unknown helper is, while an authored pattern still matches',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an automation whose regex and matchAll calls take their pattern
      // from the trigger (a field, and a concat subexpression), beside the
      // same calls with the pattern written in the config, and an unknown helper
      await startServerWithSchema(REGEX_FROM_DATA_APP)

      // WHEN: the caller sends a pattern that would match its own text
      // THEN: every expression whose pattern came from data is kept verbatim, exactly as the
      // unknown helper is, rather than rendering a match or an empty string; the authored
      // patterns match
      await expectPatternFromDataRefused(request)
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-023: an authored regex pattern is judged within a fixed step budget: past it the pattern renders no match even where the text matches, and a pattern the matcher does not read renders no match on any text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an automation with two authored patterns: one the matcher reads,
      // and one holding a look-ahead, which it does not read
      await startServerWithSchema(REGEX_FROM_DATA_APP)

      // WHEN: both run on short text, then on 30,000 characters ending with
      // the same match
      // THEN: on the short text the first renders its match and the second
      // renders nothing; on the long text the first passes the step budget and
      // renders nothing too, and the run finishes within the bound
      await expectAuthoredCapRendersNoMatch(request)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TEMPLATE-HELPER-REGRESSION: user can complete full template helpers workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'helper_log',
            fields: [
              { id: 1, name: 'upper', type: 'single-line-text' },
              { id: 2, name: 'sum', type: 'single-line-text' },
              { id: 3, name: 'now', type: 'single-line-text' },
              { id: 4, name: 'joined', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'helper-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'allHelpers',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'helper_log',
                  data: {
                    upper: '{{uppercase trigger.data.body.text}}',
                    sum: '{{add trigger.data.body.a trigger.data.body.b}}',
                    now: '{{now}}',
                    joined: '{{join trigger.data.body.tags ", "}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-001: text helpers', async () => {
        const res = await request.post('/api/automations/helper-regression/webhook', {
          data: { text: 'hello', a: 5, b: 3, tags: ['a', 'b'] },
        })
        expect(res.ok()).toBeTruthy()
        const logRes = await request.get('/api/tables/helper_log/records')
        const logs = await logRes.json()
        expect(logs.records[0].fields.upper).toBe('HELLO')
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-005: number arithmetic', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        const logs = await logRes.json()
        expect(logs.records[0].fields.sum).toBe('8')
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-009: {{now}} returns ISO timestamp', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        const logs = await logRes.json()
        expect(logs.records[0].fields.now).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-013: collection join', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        const logs = await logRes.json()
        expect(logs.records[0].fields.joined).toBe('a, b')
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-002: case helpers', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        const logs = await logRes.json()
        expect(logs.records).toBeDefined()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-003: string manipulation', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-004: HTML helpers', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-006: number formatting', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        const logs = await logRes.json()
        expect(logs.records[0].fields.sum).toBeDefined()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-007: date formatting', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-008: date manipulation', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-010: data extraction', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-011: URL extraction', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-012: collection access', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-014: logic conditional', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-015: logic comparison', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-016: encoding helpers', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-017: hashing helpers', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-018: type coercion', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        expect(logRes.ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-019: nested helper composition', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        const logs = await logRes.json()
        expect(logs.records[0].fields.upper).toBe('HELLO')
      })

      await test.step('APP-AUTOMATION-TEMPLATE-HELPER-020: {{now}} returns current ISO timestamp', async () => {
        const logRes = await request.get('/api/tables/helper_log/records')
        const logs = await logRes.json()
        expect(logs.records[0].fields.now).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      })

      // ── Story 2: APP-AUTOMATION-TEMPLATE-HELPER-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-TEMPLATE-HELPER-REGRESSION-2: a regex pattern from data is refused, stays bounded, and an authored pattern behaves as documented', async () => {
          await startServerWithSchema(REGEX_FROM_DATA_APP, { freshDatabase: true })
        })

        await test.step('APP-AUTOMATION-TEMPLATE-HELPER-021: a pathological regex pattern taken from trigger data finishes within a bound while the server keeps answering', async () => {
          await expectEvilRegexBounded(request)
        })

        await test.step('APP-AUTOMATION-TEMPLATE-HELPER-022: a regex pattern taken from data is refused and kept as its source text, as an unknown helper is, while an authored pattern still matches', async () => {
          await expectPatternFromDataRefused(request)
        })

        await test.step('APP-AUTOMATION-TEMPLATE-HELPER-023: an authored regex pattern is judged within a fixed step budget: past it the pattern renders no match even where the text matches, and a pattern the matcher does not read renders no match on any text', async () => {
          await expectAuthoredCapRendersNoMatch(request)
        })
      }
    }
  )
})
