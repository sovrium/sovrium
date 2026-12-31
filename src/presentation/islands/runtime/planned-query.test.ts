/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every island query says what it reads: it goes through `planned-query.ts`
 * and declares `meta: { reads, class }`, so a write anywhere on the page
 * refreshes exactly the elements it concerns (`apply-write.ts`). A figure that
 * reads without the query cache (the sidebar badge) registers the same facts
 * in `page-write-state.ts`, which the write runtime reads again likewise.
 *
 * A raw TanStack read outside the wrapper is the lint rule
 * `sovrium/planned-query-only`'s to refuse (`eslint/write-refresh.config.ts`).
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { listenWriteBus, tableReads } from './planned-query'
import { createIslandQueryClient } from './query-client'
import { READ_AHEAD_FRESH_MS, readAhead, readAheadStaleTime } from './read-ahead'

const ISLANDS_ROOT = join(import.meta.dir, '..')
const PLANNED_READ = /\busePlanned(?:Infinite)?Query\s*\(/g

const sourceFiles = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })

/** The text of a call's arguments, from its opening parenthesis to the matching close. */
const argumentText = (source: string, openIndex: number): string => {
  const end = Array.from(source.slice(openIndex + 1)).reduce<{
    readonly depth: number
    readonly at: number | undefined
  }>(
    (acc, char, index) => {
      if (acc.at !== undefined) return acc
      if (char === '(') return { ...acc, depth: acc.depth + 1 }
      if (char !== ')') return acc
      return acc.depth === 0 ? { ...acc, at: index } : { ...acc, depth: acc.depth - 1 }
    },
    { depth: 0, at: undefined }
  ).at
  return source.slice(openIndex + 1, openIndex + 1 + (end ?? 0))
}

const files = sourceFiles(ISLANDS_ROOT).map((path) => ({
  name: relative(ISLANDS_ROOT, path),
  source: readFileSync(path, 'utf8'),
}))

describe('every island query says what it reads', () => {
  test('every planned read declares its reads and its class', () => {
    // A floor on the walk: an empty scan would declare everything.
    expect(files.length).toBeGreaterThan(100)
    const undeclared = files.flatMap(({ name, source }) =>
      Array.from(source.matchAll(PLANNED_READ))
        .filter(
          (match) => !/\bmeta\b/.test(argumentText(source, match.index + match[0].length - 1))
        )
        .map(() => name)
    )
    expect(undeclared.filter((name) => name !== 'runtime/planned-query.ts')).toEqual([])
  })

  test('the readers of the page data go through the wrapper', () => {
    const readers = [
      'data-table/use-data-table-query.ts',
      'hooks/use-records-query.ts',
      'list/use-records-pages-query.ts',
      'parts/use-candidate-search.ts',
      'kpi/use-kpi-aggregate.ts',
      'kpi/use-kpi-records.ts',
      'kpi/use-kpi-system-value.ts',
      'chart/use-chart-aggregate.ts',
      'chart/use-chart-records.ts',
      'chart/use-chart-system-records.ts',
    ]
    const planned = readers.filter((name) =>
      /\busePlanned(?:Infinite)?Query\s*\(/.test(
        files.find((file) => file.name === name)?.source ?? ''
      )
    )
    expect(planned.length).toBe(readers.length)
    // The badge reads without the query cache: it registers what it reads instead.
    const badge = files.find((file) => file.name === 'navigation/sidebar-badge-island.tsx')
    expect(badge?.source).toMatch(/\bderivedReads\.add\(figure\)/)
    expect(badge?.source).toMatch(/const figure: DerivedRead = \{\s*reads:/)
  })
})

describe('what an element reads', () => {
  test('its own table first, then the tables its lookups and rollups come from', () => {
    expect(tableReads('companies', ['deals', 'companies'])).toEqual(['companies', 'deals'])
    expect(tableReads('notes', undefined)).toEqual(['notes'])
  })
})

describe('a page read ahead', () => {
  test('is declared like any read, marked ahead, and fresh for its turn', async () => {
    const client = createIslandQueryClient()
    const sent: string[] = []
    readAhead(client, {
      queryKey: ['ledger', 2],
      queryFn: async () => {
        sent.push('page 2')
        return { records: [], total: 60 }
      },
      meta: { reads: ['invoices'], class: 'rows', rows: { table: 'invoices' } },
    })
    await client.getQueryCache().find({ queryKey: ['ledger', 2] })?.promise
    const query = client.getQueryCache().find({ queryKey: ['ledger', 2] })
    expect(sent).toEqual(['page 2'])
    expect(query?.meta).toEqual({
      reads: ['invoices'],
      class: 'rows',
      rows: { table: 'invoices' },
      ahead: true,
    })
    expect(query === undefined ? 0 : readAheadStaleTime(query)).toBe(READ_AHEAD_FRESH_MS)
    // The element's own query replaces the meta as it turns to the page: still fresh.
    expect(readAheadStaleTime({ queryHash: query?.queryHash ?? '' })).toBe(READ_AHEAD_FRESH_MS)
    // Read ahead again while fresh: nothing more is sent.
    readAhead(client, {
      queryKey: ['ledger', 2],
      queryFn: async () => {
        sent.push('again')
        return { records: [], total: 60 }
      },
      meta: { reads: ['invoices'], class: 'rows' },
    })
    expect(sent).toEqual(['page 2'])
  })

  test('any other answer is stale at once, as before', () => {
    expect(readAheadStaleTime({ queryHash: '["ledger",1]' })).toBe(0)
  })
})

describe('the write bus', () => {
  test('applies two changes in the order they came, even when the second load would settle first', async () => {
    // GIVEN: a runtime whose first load settles after its second (as a browser may settle two
    // `import()` calls of one module still on its way)
    const settles: (() => void)[] = []
    const applied: unknown[] = []
    const runtime = { applyBusEvent: (_name: string, detail: unknown) => applied.push(detail) }
    const load = () =>
      new Promise<typeof runtime>((resolve) => {
        settles.unshift(() => resolve(runtime))
      })
    const bus = new EventTarget()
    listenWriteBus(bus, load)

    // WHEN: an automation's change, then a person's later rename of the same record, arrive
    bus.dispatchEvent(new CustomEvent('sovrium:row-event', { detail: 'status done' }))
    bus.dispatchEvent(new CustomEvent('sovrium:row-event', { detail: 'renamed' }))
    settles.forEach((settle) => settle())
    await Bun.sleep(0)

    // THEN: the rename is applied last, so it stands
    expect(applied).toEqual(['status done', 'renamed'])
  })
})
