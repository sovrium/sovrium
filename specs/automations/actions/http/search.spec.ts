/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type Server } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the `http/search` operator
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-SEARCH
 * Source: src/domain/models/app/automations/actions/http/search.ts
 *
 * A sales desk looks up each new lead's company through the search service the
 * operator runs (a SearXNG-compatible endpoint named in `SOVRIUM_SEARCH_URL`).
 * The service is a double inside the test, on an ephemeral port: it records the
 * queries it receives and answers what the test sets.
 */

test.use({ serverMode: 'inprocess' })

/** A result as the search service answers it. */
interface ServiceResult {
  readonly title: string
  readonly url: string
  readonly content: string
  readonly [extra: string]: unknown
}

/** The search service double. */
interface SearchServiceDouble {
  readonly url: string
  readonly queries: () => readonly URLSearchParams[]
  readonly answer: (status: number, body: string) => void
  readonly stop: () => Promise<void>
}

/** Results a SearXNG instance answers for "Lefort Menuiserie". */
const LEFORT_RESULTS: readonly ServiceResult[] = [
  {
    title: 'Lefort Menuiserie — Agencement sur mesure à Nantes',
    url: 'https://lefort-menuiserie.example/',
    content: 'Menuiserie et agencement de cuisines sur mesure depuis 1987.',
    engine: 'duckduckgo',
  },
  {
    title: 'Lefort Menuiserie (Nantes) — fiche entreprise',
    url: 'https://annuaire.example/lefort-menuiserie',
    content: 'SIREN, dirigeants et chiffres clés de Lefort Menuiserie.',
    engine: 'bing',
  },
  {
    title: 'Lefort Menuiserie sur LinkedIn',
    url: 'https://www.linkedin.example/company/lefort-menuiserie',
    content: '24 abonnés. Menuiserie, Nantes.',
    engine: 'google',
  },
  {
    title: 'Avis clients Lefort Menuiserie',
    url: 'https://avis.example/lefort',
    content: '4,8 sur 5 selon 37 avis.',
    engine: 'qwant',
  },
]

/** Start a search service answering `LEFORT_RESULTS` until told otherwise. */
async function startSearchService(): Promise<SearchServiceDouble> {
  const queries: URLSearchParams[] = []
  const reply = { status: 200, body: JSON.stringify({ results: LEFORT_RESULTS }) }
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://search.local')
    if (url.pathname === '/search') queries.push(url.searchParams)
    res.writeHead(reply.status, { 'Content-Type': 'application/json' })
    res.end(reply.body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('search did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    queries: () => [...queries],
    answer: (status, body) => {
      reply.status = status
      reply.body = body
    },
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** A webhook automation searching what `query` renders to. */
const searchOnWebhook = (name: string, props: Record<string, unknown>, extra = {}) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  ...extra,
  actions: [
    {
      name: 'findCompany',
      type: 'http' as const,
      operator: 'search' as const,
      props: { query: '{{trigger.data.body.company}}', ...props },
    },
  ],
})

/** The sales desk: a three-result search, a default search, and a confidential loop. */
const salesDeskApp = {
  name: 'sales-desk',
  automations: [
    searchOnWebhook('find-company', { limit: 3, language: 'fr' }),
    searchOnWebhook('find-company-default', {}),
    {
      name: 'research-leads',
      confidential: true,
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'eachLead',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.body.companies}}',
            actions: [
              {
                name: 'findLead',
                type: 'http' as const,
                operator: 'search' as const,
                props: { query: '{{loop.item}} siège social', limit: 1 },
              },
            ],
          },
        },
      ],
    },
  ],
}

/** Search for `company` through `automation`; answers the run and its first step. */
async function searchFor(
  fixtures: { request: APIRequestContext; executeQuery: ExecuteQueryFn },
  automation: string,
  body: Record<string, unknown>
) {
  await fixtures.request.post(`/api/automations/${automation}/webhook`, { data: body })
  const run = await getLatestRunByName(fixtures.executeQuery, automation)
  const [step] = await findRunSteps(fixtures.executeQuery, run.id)
  return { run, step }
}

/** Everything a run's row and its step rows hold, as text. */
async function storedRunText(executeQuery: ExecuteQueryFn, runId: string): Promise<string> {
  const rows = await executeQuery(
    `SELECT row_to_json(r)::text AS t FROM system.automation_runs r WHERE id = $1
     UNION ALL
     SELECT row_to_json(s)::text FROM system.automation_run_steps s WHERE run_id = $1`,
    [runId]
  )
  return rows.rows.map((row: { t: string }) => row.t).join('\n')
}

type Fixtures = { request: APIRequestContext; executeQuery: ExecuteQueryFn }

/** -001: the rendered query reaches the service, and the first `limit` results come back. */
async function expectQueryAnswered(fixtures: Fixtures, service: SearchServiceDouble) {
  // WHEN: a lead arrives for Lefort Menuiserie
  const { run, step } = await searchFor(fixtures, 'find-company', { company: 'Lefort Menuiserie' })

  // THEN: the service received the rendered query, asked as JSON, in French
  expect(run.status).toBe('completed')
  const asked = service.queries().at(-1)
  expect(asked?.get('q')).toBe('Lefort Menuiserie')
  expect(asked?.get('format')).toBe('json')
  expect(asked?.get('language')).toBe('fr')

  // AND: the step answers the first three results, normalised
  expect(step?.output).toEqual({
    count: 3,
    results: LEFORT_RESULTS.slice(0, 3).map((r) => ({
      title: r.title,
      url: r.url,
      snippet: r.content,
    })),
  })
}

/** -002: a hostile answer is normalised: other schemes dropped, text cut, extra keys gone. */
async function expectResultsNormalised(fixtures: Fixtures, service: SearchServiceDouble) {
  // GIVEN: a service answering a javascript: link, an over-long title and snippet, and extra keys
  service.answer(
    200,
    `{"results":[{"title":"Click me","url":"javascript:alert(1)","content":"x"},` +
      `{"title":"${'T'.repeat(450)}","url":"https://long.example/","content":"${'S'.repeat(1500)}","__proto__":{"polluted":true},"score":9}]}`
  )

  // WHEN: the default search runs
  const { step } = await searchFor(fixtures, 'find-company-default', { company: 'Lefort' })

  // THEN: only the https result is kept, its title cut at 300 and its snippet at 1000
  const output = step?.output as {
    readonly count: number
    readonly results: readonly Record<string, unknown>[]
  }
  expect(output.count).toBe(1)
  expect(output.results[0]).toEqual({
    title: 'T'.repeat(300),
    url: 'https://long.example/',
    snippet: 'S'.repeat(1000),
  })
  expect(Object.keys(output.results[0] ?? {}).sort()).toEqual(['snippet', 'title', 'url'])
  expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
}

/** -004: bad queries fail by bound, never quoted, and the service receives nothing. */
async function expectBadQueriesRefused(fixtures: Fixtures, service: SearchServiceDouble) {
  const before = service.queries().length
  for (const [company, bound] of [
    ['', '1'],
    [`Lefort ${'secret-dossier '.repeat(30)}`, '400'],
    ['Lefort\u001b[2J Menuiserie', 'U+001B'],
  ] as const) {
    // WHEN: the query renders empty, past 400 characters or with a control character
    const { step } = await searchFor(fixtures, 'find-company', { company })

    // THEN: the step fails naming the bound, without quoting the query
    expect(step?.status, `query ${JSON.stringify(company.slice(0, 10))}`).toBe('failed')
    expect(String(step?.error)).toContain(bound)
    expect(String(step?.error)).not.toContain('secret-dossier')
  }
  // AND: the service was never asked
  expect(service.queries()).toHaveLength(before)
}

/** -005: an oversized, non-JSON or failing answer fails the step by bound or status. */
async function expectBadAnswersFail(fixtures: Fixtures, service: SearchServiceDouble) {
  for (const [status, body, named] of [
    [200, `{"results":[],"pad":"${'p'.repeat(1_100_000)}"}`, /1 MiB|1048576/],
    [200, '<html>Too many requests</html>', /JSON/],
    [503, '{"error":"maintenance"}', /503/],
  ] as const) {
    // GIVEN: the service answers this way
    service.answer(status, body)

    // WHEN: a search runs
    const { step } = await searchFor(fixtures, 'find-company', { company: 'Lefort' })

    // THEN: the step fails naming what was wrong
    expect(step?.status, String(named)).toBe('failed')
    expect(String(step?.error)).toMatch(named)
  }
  service.answer(200, JSON.stringify({ results: LEFORT_RESULTS }))
}

/** -007: a confidential loop searches every company and keeps no query or result. */
async function expectConfidentialLoop(fixtures: Fixtures, service: SearchServiceDouble) {
  // WHEN: three companies are researched in one confidential run
  const { run } = await searchFor(fixtures, 'research-leads', {
    companies: ['Atelier Brossard', 'Garnier Bois', 'Ébénisterie Ferrand'],
  })

  // THEN: each was searched
  expect(run.status).toBe('completed')
  expect(
    service
      .queries()
      .slice(-3)
      .map((q) => q.get('q'))
  ).toEqual([
    'Atelier Brossard siège social',
    'Garnier Bois siège social',
    'Ébénisterie Ferrand siège social',
  ])

  // AND: the run keeps neither the queries nor what they found
  const stored = await storedRunText(fixtures.executeQuery, run.id)
  expect(stored).not.toContain('Garnier Bois')
  expect(stored).not.toContain('lefort-menuiserie.example')
}

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-SEARCH: Search the web through the operator service', () => {
  test(
    "APP-AUTOMATION-ACTION-HTTP-SEARCH-001: A search step sends the rendered query to the operator's service as `q` with `format=json` and answers its first `limit` results as title, url and snippet",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const service = await startSearchService()
      try {
        // GIVEN: the sales desk on the operator's search service
        await startServerWithSchema(salesDeskApp, { env: { SOVRIUM_SEARCH_URL: service.url } })
        // WHEN: a lead arrives for Lefort Menuiserie
        // THEN: the service is asked the rendered query and its first results come back
        await expectQueryAnswered({ request, executeQuery }, service)
      } finally {
        await service.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-SEARCH-002: A result whose URL is not http or https is dropped, an over-long title and snippet are cut, and a field the service adds, `__proto__` included, is not carried into the output',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const service = await startSearchService()
      try {
        // GIVEN: the sales desk on a search service whose answers the test sets
        await startServerWithSchema(salesDeskApp, { env: { SOVRIUM_SEARCH_URL: service.url } })
        // WHEN: the service answers a hostile list of results
        // THEN: other schemes are dropped, text is cut and extra keys are gone
        await expectResultsNormalised({ request, executeQuery }, service)
      } finally {
        await service.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-SEARCH-003: With no service configured the step fails naming SOVRIUM_SEARCH_URL, and a value that is not an http or https URL refuses to start naming the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a host that names no search service
      await startServerWithSchema(salesDeskApp)

      // WHEN: a lead arrives
      const { run, step } = await searchFor({ request, executeQuery }, 'find-company', {
        company: 'Lefort Menuiserie',
      })

      // THEN: the step fails naming the variable to set
      expect(run.status).toBe('failed')
      expect(String(step?.error)).toContain('SOVRIUM_SEARCH_URL')

      // WHEN / THEN: a value that is not an http or https URL refuses the boot, naming it
      const refusal = await bootRefusal(
        startServerWithSchema(salesDeskApp, {
          mode: 'spawn',
          env: { SOVRIUM_SEARCH_URL: 'searx.internal:8888' },
          freshDatabase: true,
        })
      )
      expect(refusal).toBeDefined()
      expect(refusal).toContain('SOVRIUM_SEARCH_URL')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-SEARCH-004: An empty query, one past 400 characters and one holding a control character fail the step naming the bound, without quoting the query, and the service receives nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const service = await startSearchService()
      try {
        // GIVEN: the sales desk on the operator's search service
        await startServerWithSchema(salesDeskApp, { env: { SOVRIUM_SEARCH_URL: service.url } })
        // WHEN: the query renders empty, too long or with a control character
        // THEN: each fails by its bound and the service is never asked
        await expectBadQueriesRefused({ request, executeQuery }, service)
      } finally {
        await service.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-SEARCH-005: A service answer past 1 MiB, one that is not JSON and a status outside 2xx each fail the step naming the bound or the status',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const service = await startSearchService()
      try {
        // GIVEN: the sales desk on a search service whose answers the test sets
        await startServerWithSchema(salesDeskApp, { env: { SOVRIUM_SEARCH_URL: service.url } })
        // WHEN: the service answers too much, not JSON, or a 503
        // THEN: each fails the step naming the bound or the status
        await expectBadAnswersFail({ request, executeQuery }, service)
      } finally {
        await service.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-SEARCH-006: A service host outside SOVRIUM_EGRESS_ALLOW_HOSTS is refused naming the host and receives nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const service = await startSearchService()
      try {
        // GIVEN: a host whose outbound allow-list names only a payments API
        await startServerWithSchema(salesDeskApp, {
          env: { SOVRIUM_SEARCH_URL: service.url, SOVRIUM_EGRESS_ALLOW_HOSTS: 'api.stripe.com' },
        })

        // WHEN: a lead arrives
        const { step } = await searchFor({ request, executeQuery }, 'find-company', {
          company: 'Lefort Menuiserie',
        })

        // THEN: the step fails naming the service's host, which was never asked
        expect(step?.status).toBe('failed')
        expect(String(step?.error)).toContain('127.0.0.1')
        expect(service.queries()).toEqual([])
      } finally {
        await service.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-SEARCH-007: Searching each company of a list in a loop in a confidential automation answers every search, while neither the queries nor the results reach the run's rows",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const service = await startSearchService()
      try {
        // GIVEN: the sales desk on the operator's search service
        await startServerWithSchema(salesDeskApp, { env: { SOVRIUM_SEARCH_URL: service.url } })
        // WHEN: three companies are researched in one confidential run
        // THEN: every search is answered and the run keeps none of them
        await expectConfidentialLoop({ request, executeQuery }, service)
      } finally {
        await service.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-SEARCH-REGRESSION: the sales desk searches through the operator service, bounded and guarded',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const service = await startSearchService()
      try {
        // One boot serves -001, -002, -004, -005 and -007; -003 and -006 boot their own host.
        await startServerWithSchema(salesDeskApp, { env: { SOVRIUM_SEARCH_URL: service.url } })
        const fixtures = { request, executeQuery }

        await test.step('APP-AUTOMATION-ACTION-HTTP-SEARCH-001: the query is answered with the first results', async () => {
          await expectQueryAnswered(fixtures, service)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-SEARCH-004: bad queries are refused by bound', async () => {
          await expectBadQueriesRefused(fixtures, service)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-SEARCH-007: a confidential loop keeps no query', async () => {
          await expectConfidentialLoop(fixtures, service)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-SEARCH-002: a hostile answer is normalised', async () => {
          await expectResultsNormalised(fixtures, service)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-SEARCH-005: a bad answer fails by bound or status', async () => {
          await expectBadAnswersFail(fixtures, service)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-SEARCH-003: no service fails naming the variable', async () => {
          // An in-process reboot keeps the previous boot's variables: blank it.
          await startServerWithSchema(salesDeskApp, {
            env: { SOVRIUM_SEARCH_URL: '' },
            freshDatabase: true,
          })
          const { step } = await searchFor(fixtures, 'find-company', { company: 'Lefort' })
          expect(String(step?.error)).toContain('SOVRIUM_SEARCH_URL')
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-SEARCH-006: a host outside the allow-list is refused', async () => {
          const asked = service.queries().length
          await startServerWithSchema(salesDeskApp, {
            env: { SOVRIUM_SEARCH_URL: service.url, SOVRIUM_EGRESS_ALLOW_HOSTS: 'api.stripe.com' },
            freshDatabase: true,
          })
          const { step } = await searchFor(fixtures, 'find-company', { company: 'Lefort' })
          expect(String(step?.error)).toContain('127.0.0.1')
          expect(service.queries()).toHaveLength(asked)
        })
      } finally {
        await service.stop()
      }
    }
  )
})
