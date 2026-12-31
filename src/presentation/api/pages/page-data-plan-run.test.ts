/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { Hono } from 'hono'
import { BatchedReadDispatch } from '@/application/ports/services/batched-read-dispatch'
import { drawPagePartsWithPlan } from '@/application/use-cases/pages/draw-page-parts-with-plan'
import { drawPageWithPlan } from '@/application/use-cases/pages/run-page-data-plan'
import { sanitizeRichTextHTML } from '@/domain/kernel/sanitize/html-sanitization'
import { keptPageRowsOfRequest } from '@/infrastructure/server/cache/kept-reads-scope'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import {
  admittedReads,
  planReadsOf,
  plannedKeysIn,
  systemEndpointsOf,
  withheldFromPlan,
  type PlanRunInputs,
} from './page-data-plan-run'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'
import type { Context as RequestContext } from 'hono'

describe('plannedKeysIn', () => {
  test('reads the key an island host carries, in page order, entities decoded', () => {
    const html =
      '<div data-island="kpi" data-planned-read="/api/tables/deals/aggregate?aggregate=count"></div>' +
      '<section class="x" data-planned-read="/api/tables/a/records?filter=%7B&amp;limit=10"></section>'
    expect(plannedKeysIn(html)).toEqual([
      '/api/tables/deals/aggregate?aggregate=count',
      '/api/tables/a/records?filter=%7B&limit=10',
    ])
  })

  test("never reads a key a record's text spells out", () => {
    const text = ' data-planned-read="/api/auth/get-session"'
    const html = `<main id="main-content"><p>${sanitizeRichTextHTML(`<p>${text}</p>`)}</p></main>`
    expect(html).toContain(text) // the sanitizer leaves the quotes of text as they are
    expect(plannedKeysIn(html)).toEqual([])
  })

  test('never reads an attribute the sanitizer dropped', () => {
    expect(plannedKeysIn(sanitizeRichTextHTML('<p data-planned-read="/x">y</p>'))).toEqual([])
  })
})

describe('admittedReads', () => {
  test('a render makes at most its bound of reads, the first ones it asks for', () => {
    const reads = admittedReads(2)
    expect(reads.made('/a?at=1')).toBe(true)
    expect(reads.made('/b')).toBe(true)
    expect(reads.made('/a?at=1')).toBe(true)
    expect(reads.made('/c')).toBe(false)
    expect(reads.answered(['/c', '/b', '/a?at=1'])).toEqual(['/b', '/a?at=1'])
  })

  test('a key that differs from one render to the next is made, never past the bound', () => {
    const reads = admittedReads(1)
    expect(reads.made('/w?start=2026-11-20T08:00:00.001Z')).toBe(true)
    expect(reads.made('/w?start=2026-11-20T08:00:00.002Z')).toBe(false)
  })

  test('the reads a page names but never asked for fill what the bound leaves, in page order', () => {
    const reads = admittedReads(3)
    expect(reads.made('/grid')).toBe(true)
    expect(reads.answered(['/views', '/grid', '/spark', '/more'])).toEqual([
      '/views',
      '/grid',
      '/spark',
    ])
  })

  test('dispatched counts each distinct read made, by the draw or for the block, once', () => {
    const reads = admittedReads(12)
    reads.made('/grid')
    reads.made('/grid')
    reads.made('/kpi')
    reads.answered(['/views', '/grid', '/kpi'])
    expect(reads.dispatched()).toBe(3)
  })

  test('a read the draw asked for is one it needs; a read only the page names feeds a data block', () => {
    const reads = admittedReads(3)
    reads.made('/grid')
    reads.answered(['/grid', '/board'])
    expect(reads.drawNeeds?.('/grid')).toBe(true)
    expect(reads.drawNeeds?.('/board')).toBe(false)
  })

  test('nothing admitted makes and answers nothing', () => {
    const reads = admittedReads(0)
    expect(reads.made('/a')).toBe(false)
    expect(reads.answered(['/a'])).toEqual([])
  })
})

const over = (app: object) => app as unknown as HonoAppConfig['app']

describe('systemEndpointsOf', () => {
  const pages = [
    {
      name: 'accounts',
      path: '/accounts',
      components: [{ type: 'table', dataSource: { system: { endpoint: '/api/admin/users' } } }],
    },
  ]

  test('reads one list of pages once, whichever app is rebuilt over it', () => {
    const endpoints = systemEndpointsOf(over({ name: 'console', pages }))
    expect([...endpoints]).toEqual(['/api/admin/users'])
    expect(systemEndpointsOf(over({ name: 'console', pages, tables: [] }))).toBe(endpoints)
  })

  test('names none for an app that declares no page', () => {
    expect(systemEndpointsOf(over({ name: 'api' })).size).toBe(0)
  })
})

describe('withheldFromPlan', () => {
  const app = {
    tables: [
      { id: 1, name: 'budgets', permissions: { share: ['member'] } },
      { id: 2, name: 'orders', permissions: { read: 'all' } },
      { id: 3, name: 'notes' },
    ],
  } as unknown as HonoAppConfig['app']

  test('withholds every read of a table whose records can be shared, by name or id', () => {
    expect(withheldFromPlan(app, '/api/tables/budgets/records?limit=25&page=1')).toBe(true)
    expect(withheldFromPlan(app, '/api/tables/budgets/views/open/records')).toBe(true)
    expect(withheldFromPlan(app, '/api/tables/budgets/aggregate?aggregate=count')).toBe(true)
    expect(withheldFromPlan(app, '/api/tables/1/records')).toBe(true)
  })

  test('plans the reads of every other table, and of anything that is no table read', () => {
    expect(withheldFromPlan(app, '/api/tables/orders/records?limit=25&page=1')).toBe(false)
    expect(withheldFromPlan(app, '/api/tables/notes/records')).toBe(false)
    expect(withheldFromPlan(app, '/api/analytics/overview')).toBe(false)
    expect(withheldFromPlan({} as HonoAppConfig['app'], '/api/tables/budgets/records')).toBe(false)
  })
})

const OPEN = '/api/tables/orders/records?limit=25&page=1'
const LEFT = '/api/tables/budgets/records?limit=25&page=1'

/** A page planning two reads, one of them left to the browser. */
const inputsOf = (bound = 4): PlanRunInputs => ({
  reader: { asVisitor: true },
  systemEndpoints: new Set(),
  bound,
  withheld: (key) => key === LEFT,
})

/** A request no server published services for: enough for a plan that draws nothing. */
const bareRequest = { get: () => undefined } as unknown as RequestContext

const hostOf = (key: string): string => `<div data-island="list" data-planned-read="${key}"></div>`

/** A dispatch answering every read, recording the paths it was asked. */
const dispatchOf = () => {
  const read: string[] = []
  const service: BatchedReadDispatch['Service'] = {
    admit: () => Effect.succeed({ release: (unused: number) => Effect.succeed(unused) }),
    read: (path) =>
      Effect.sync(() => {
        read.push(path)
        return { status: 200, body: { path } }
      }),
    unknownAddress: { status: 404, body: null },
  }
  return { service, read }
}

/** Every key a piece of HTML names, the plan's own narrowing left out: a path that forgot it. */
const everyKeyIn = (html: string): readonly string[] => plannedKeysIn(html)

describe('planReadsOf: the one place a page’s plan is narrowed', () => {
  test('a read left to the browser is never made by the draw and never answered for a block', () => {
    const { reads, keysIn } = planReadsOf(bareRequest, inputsOf())
    expect(reads.made(LEFT)).toBe(false)
    expect(reads.made(OPEN)).toBe(true)
    expect(reads.answered([LEFT, OPEN])).toEqual([OPEN])
    expect(keysIn(`${hostOf(LEFT)}${hostOf(OPEN)}`)).toEqual([OPEN])
    // It spent nothing of the page's bound either.
    expect(reads.dispatched()).toBe(1)
  })

  test('it does not count against the most reads a page plans', () => {
    const others = Array.from({ length: 50 }, (_, index) => `/api/tables/t${String(index)}/records`)
    const { keysIn } = planReadsOf(bareRequest, {
      ...inputsOf(60),
      withheld: (key) => key !== OPEN,
    })
    expect(keysIn([...others, OPEN].map(hostOf).join(''))).toEqual([OPEN])
  })

  test('a page drawn whole carries no such answer, even handed every key the page names', async () => {
    const { service, read } = dispatchOf()
    const { reads } = planReadsOf(bareRequest, inputsOf())
    const drawn = `${hostOf(LEFT)}${hostOf(OPEN)}`
    const { answers } = await Effect.runPromise(
      drawPageWithPlan(
        4,
        {
          draw: (made) => Effect.sync(() => [LEFT, OPEN].filter(made).map(hostOf).join('')),
          keysIn: () => everyKeyIn(drawn),
        },
        reads
      ).pipe(Effect.provideService(BatchedReadDispatch, service))
    )
    expect(Object.keys(answers ?? {})).toEqual([OPEN])
    expect(read).toEqual(['/api/tables/orders/records'])
  })

  test('a page sent in parts carries no such answer in any part, even handed every key each part names', async () => {
    const { service, read } = dispatchOf()
    const { reads } = planReadsOf(bareRequest, inputsOf())
    const parts: Readonly<Record<string, unknown>>[] = []
    const made: boolean[] = []
    const outcome = await Effect.runPromise(
      drawPagePartsWithPlan(
        4,
        {
          open: (allowed) =>
            Effect.sync(() => {
              made.push(allowed(LEFT), allowed(OPEN))
              return {
                segments: [hostOf(LEFT), hostOf(OPEN)],
                sections: [Effect.succeed(hostOf(LEFT))],
                closing: '</main>',
              }
            }),
          wholeKeysIn: everyKeyIn,
          keysIn: everyKeyIn,
          sectionFailed: () => Effect.succeed(''),
          send: (part) => Effect.sync(() => void parts.push(part.answers)),
          gone: Effect.never,
        },
        reads
      ).pipe(Effect.provideService(BatchedReadDispatch, service))
    )
    const carried =
      outcome.kind === 'assembled' ? [outcome.answers] : outcome.kind === 'sent' ? parts : []
    expect(made).toEqual([false, true])
    expect(carried.flatMap((answers) => Object.keys(answers))).toEqual([OPEN])
    expect(read).toEqual(['/api/tables/orders/records'])
  })

  test('its draw runs in the request’s kept-rows scope, and so does a section drawn after it returned', async () => {
    const seen: boolean[] = []
    const app = new Hono()
    app.use('*', domainContextMiddleware(Context.empty() as unknown as DomainContext))
    app.get('*', async (c) => {
      const late = Promise.withResolvers<void>()
      const drawn = await planReadsOf(c, inputsOf()).scoped(async () => {
        seen.push(keptPageRowsOfRequest() !== undefined)
        // A late section: started by the draw, read once the draw has returned.
        return {
          section: late.promise.then(() => seen.push(keptPageRowsOfRequest() !== undefined)),
        }
      })
      late.resolve()
      await drawn.section
      seen.push(keptPageRowsOfRequest() !== undefined)
      return c.text('ok')
    })
    await app.request('/')
    // Inside the draw, inside what it started, and not outside it.
    expect(seen).toEqual([true, true, false])
  })
})

const sourceOf = (file: string): Promise<string> => Bun.file(new URL(file, import.meta.url)).text()
const flat = (source: string): string => source.replace(/\s+/g, ' ')

describe('every way of answering a page builds its plan in one place', () => {
  test('no other file of the page routes names the plan’s keys, its tally or a data block without it', async () => {
    const glob = new Bun.Glob('**/*.{ts,tsx}')
    const files = (
      await Array.fromAsync(glob.scan({ cwd: new URL('..', import.meta.url).pathname }))
    ).filter((file) => !/\.test\.tsx?$/.test(file) && file !== 'pages/page-data-plan-run.ts')
    const offenders = (
      await Promise.all(
        files.map(async (file) => {
          const source = await sourceOf(`../${file}`)
          const namesPlanInternals = /\b(plannedKeysToRun|plannedKeysIn|admittedReads)\b/.test(
            source
          )
          const runsOrBuilds =
            /\b(drawPageWithPlan|drawPagePartsWithPlan|answerAdmittedReads|runPageDataPlan|pageDataBlockHtml|pagePartDataBlockHtml)\(/.test(
              source
            )
          return namesPlanInternals || (runsOrBuilds && !/\bplanReadsOf\(/.test(source))
            ? [file]
            : []
        })
      )
    ).flat()
    expect(files.length).toBeGreaterThan(100)
    expect(files).toContain('pages/page-parts-answer.ts')
    expect(offenders).toEqual([])
  })

  test('the answer in parts takes its tally, its keys and its scope from the plan, for GET and HEAD', async () => {
    const source = flat(await sourceOf('./page-parts-answer.ts'))
    expect(source).toContain('const { reads, keysIn, scoped } = planReadsOf(c, inputs)')
    expect(source).toContain('drawPagePartsWithPlan(inputs.bound, plan, reads)')
    // Every draw of the page, the head-only one included, runs inside the plan's scope.
    const draws = source.match(/config\.renderPage\(/g) ?? []
    const scoped = source.match(/scoped\(async \(\) => config\.renderPage\(/g) ?? []
    expect(draws.length).toBe(2)
    expect(scoped.length).toBe(draws.length)
  })

  test('the page drawn whole takes them from the same place', async () => {
    const source = flat(await sourceOf('./page-data-plan-run.ts'))
    expect(source).toContain('const { reads, keysIn, scoped } = planReadsOf(c, inputs)')
    expect(source).toContain('drawPageWithPlan(inputs.bound, plan, reads,')
    expect(source.match(/\badmittedReads\(/g)?.length).toBe(1)
  })
})
