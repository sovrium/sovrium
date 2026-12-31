/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { fetchSystemDetailEndpoint, parseSystemDetailEnvelope } from './use-system-detail-fetch'
import {
  buildSystemQueryString,
  parseSystemEnvelope,
  readNextCursor,
} from './use-system-source-fetch'
import type { SystemDetailSource } from '@/domain/models/app/pages/components/system-detail-source'
import type { SystemSource } from '@/domain/models/app/pages/components/system-source'

const RUNS: SystemSource = { endpoint: '/api/admin/automations/runs' }

/** The run-detail binding the console's drawer declares. */
const RUN_DETAIL: SystemDetailSource = {
  endpoint: '/api/admin/automations/runs/:runId',
  param: 'runId',
}

/** Parse a built query string so assertions read a param, not a substring. */
const params = (query: string) => new URLSearchParams(query)

describe('buildSystemQueryString — position', () => {
  test('sends the 1-based page when there is no cursor', () => {
    const p = params(buildSystemQueryString({ system: RUNS, pagination: { pageIndex: 2 } }))
    expect(p.get('page')).toBe('3')
    expect(p.get('cursor')).toBeNull()
  })

  test('a cursor REPLACES page rather than joining it', () => {
    // The cursor endpoints drop `page` from their query allow-list, so a request
    // carrying both asks by cursor and is answered with page 1 — the silent
    // re-serve this contract exists to prevent.
    const p = params(
      buildSystemQueryString({ system: RUNS, pagination: { pageIndex: 0 }, cursor: 'abc123' })
    )
    expect(p.get('cursor')).toBe('abc123')
    expect(p.get('page')).toBeNull()
  })

  test('a grid that numbers no pages sends no page, so a two-way endpoint answers with its cursor', () => {
    const p = params(
      buildSystemQueryString({ system: RUNS, pagination: { pageIndex: 0 }, unnumbered: true })
    )
    expect(p.get('page')).toBeNull()
    expect(p.get('cursor')).toBeNull()
  })

  test('a continuation of an unnumbered grid still carries its cursor', () => {
    const p = params(
      buildSystemQueryString({
        system: RUNS,
        pagination: { pageIndex: 0 },
        unnumbered: true,
        cursor: 'abc123',
      })
    )
    expect(p.get('cursor')).toBe('abc123')
    expect(p.get('page')).toBeNull()
  })
})

describe('buildSystemQueryString — limit precedence', () => {
  test("a static system.query.limit survives the grid's own page size", () => {
    // The author's declared limit wins over the grid's `pagination.pageSize`:
    // set the other way round, the declaration would be inert on every grid
    // whose page size differs.
    const p = params(
      buildSystemQueryString({
        system: { ...RUNS, query: { limit: '5' } },
        pagination: { pageIndex: 0, pageSize: 25 },
      })
    )
    expect(p.get('limit')).toBe('5')
  })

  test('the page size still supplies limit when nothing declared one', () => {
    const p = params(
      buildSystemQueryString({ system: RUNS, pagination: { pageIndex: 0, pageSize: 25 } })
    )
    expect(p.get('limit')).toBe('25')
  })

  test('a dynamic filter param may still override the static limit', () => {
    const p = params(
      buildSystemQueryString({
        system: { ...RUNS, query: { limit: '5' } },
        systemQuery: { limit: '50' },
        pagination: { pageIndex: 0, pageSize: 25 },
      })
    )
    expect(p.get('limit')).toBe('50')
  })
})

describe('buildSystemQueryString — the continuation carries the whole question', () => {
  test('sort and search ride along with the cursor', () => {
    // A continuation that drops the narrowing widens the result set mid-scroll,
    // which is how "load more" quietly becomes a re-query of everything.
    const p = params(
      buildSystemQueryString({
        system: { ...RUNS, query: { status: 'failed' } },
        pagination: { pageIndex: 0 },
        cursor: 'tok',
        sortParam: 'startedAt:desc',
        globalFilter: 'bump-views',
      })
    )
    expect(p.get('cursor')).toBe('tok')
    expect(p.get('q')).toBe('bump-views')
    expect(p.get('sort')).toBe('startedAt:desc')
    expect(p.get('status')).toBe('failed')
  })
})

describe('buildSystemQueryString — published values over static ones', () => {
  const AUDIT: SystemSource = { endpoint: '/api/admin/audit-log', query: { reads: 'false' } }

  test('a published value overrides the static one', () => {
    const p = params(
      buildSystemQueryString({
        system: AUDIT,
        systemQuery: { reads: 'true' },
        pagination: { pageIndex: 0 },
      })
    )
    expect(p.get('reads')).toBe('true')
  })

  test('an empty published value falls back to the static one instead of deleting it', () => {
    // A switch turned off publishes '': the grid's declared `reads=false` must
    // stand, not vanish into "no parameter", which the endpoint reads as "all".
    const p = params(
      buildSystemQueryString({
        system: AUDIT,
        systemQuery: { reads: '' },
        pagination: { pageIndex: 0 },
      })
    )
    expect(p.get('reads')).toBe('false')
  })

  test('an empty published value with no static one sends no param', () => {
    const p = params(
      buildSystemQueryString({
        system: RUNS,
        systemQuery: { automation: '' },
        pagination: { pageIndex: 0 },
      })
    )
    expect(p.has('automation')).toBe(false)
  })
})

describe('readNextCursor', () => {
  test('a non-empty string is the continuation', () => {
    expect(readNextCursor({ nextCursor: 'tok' })).toEqual({ nextCursor: 'tok' })
  })

  test.each([
    ['null — the end of the feed', { nextCursor: null }],
    ['an absent key', {}],
    ['an empty string, which would ask the server to resume from nowhere', { nextCursor: '' }],
    ['a non-string', { nextCursor: 42 }],
  ])('%s yields no key at all', (_label, json) => {
    // The key must be genuinely ABSENT, not present-and-undefined: the consumer
    // decides whether to offer "load more" on presence.
    const result = readNextCursor(json as { readonly nextCursor?: unknown })
    expect(result).toEqual({})
    expect('nextCursor' in result).toBe(false)
  })
})

describe('parseSystemEnvelope — sortKeys', () => {
  test('carries the keys an endpoint names beside the rows', () => {
    const result = parseSystemEnvelope(RUNS, undefined, { items: [], sortKeys: ['startedAt'] })
    expect(result.sortKeys).toEqual(['startedAt'])
  })

  test('an endpoint naming none yields no key at all', () => {
    const result = parseSystemEnvelope(RUNS, undefined, { items: [] })
    expect('sortKeys' in result).toBe(false)
    expect('sortKeys' in parseSystemEnvelope(RUNS, undefined, { items: [], sortKeys: 'x' })).toBe(
      false
    )
  })
})

describe('parseSystemEnvelope', () => {
  test('lifts nextCursor off the wire alongside the rows', () => {
    const result = parseSystemEnvelope(RUNS, undefined, {
      items: [{ id: 'r1' }, { id: 'r2' }],
      nextCursor: 'tok',
    })
    expect(result.records).toHaveLength(2)
    expect(result.nextCursor).toBe('tok')
  })

  test('the end of a feed reports rows without a continuation', () => {
    const result = parseSystemEnvelope(RUNS, undefined, {
      items: [{ id: 'r3' }],
      nextCursor: null,
    })
    expect(result.records).toHaveLength(1)
    expect('nextCursor' in result).toBe(false)
  })

  test('reading the cursor does not disturb the appliedQuery tri-state', () => {
    // `appliedQuery: null` means "searches server-side, no term supplied" and
    // must stay distinguishable from an absent key.
    const result = parseSystemEnvelope(RUNS, undefined, {
      items: [],
      nextCursor: 'tok',
      appliedQuery: null,
    })
    expect(result.appliedQuery).toBeNull()
    expect('appliedQuery' in result).toBe(true)
  })

  test('lifts a record envelope’s nested fields bag onto the row', () => {
    // `/api/tables/:t/records` answers `{ id, fields: {...} }`, so without the
    // lift `$record.name` resolves to nothing and the list renders empty rows.
    const source: SystemSource = { endpoint: '/api/tables/alpha/records', rowsKey: 'records' }
    const result = parseSystemEnvelope(source, undefined, {
      records: [{ id: 'r1', fields: { name: 'Alpha One' } }],
    })
    expect(result.records[0]).toEqual({ id: 'r1', name: 'Alpha One' })
  })

  test('leaves an ARRAY-valued fields key alone', () => {
    // `/api/admin/tables` rows carry `fields: [...]` — a list of field
    // DEFINITIONS. Flattening it would spread array indices across the row.
    const source: SystemSource = { endpoint: '/api/admin/tables', rowsKey: 'items' }
    const result = parseSystemEnvelope(source, undefined, {
      items: [{ id: 't1', name: 'alpha', fields: [{ name: 'title' }] }],
    })
    expect(result.records[0]).toEqual({ id: 't1', name: 'alpha', fields: [{ name: 'title' }] })
  })

  test('leaves a row with no fields key untouched', () => {
    const result = parseSystemEnvelope(RUNS, undefined, { items: [{ id: 'r1', status: 'ok' }] })
    expect(result.records[0]).toEqual({ id: 'r1', status: 'ok' })
  })
})

// The GRID and the DRAWER describe the same run, so they must spell its status
// the same way. These pin both halves of that: the two read paths, and the two
// depths within one run.
describe('run-status vocabulary', () => {
  test('a named runs grid reads the operator’s word, not the engine’s', () => {
    const result = parseSystemEnvelope(RUNS, 'runs-grid', {
      items: [{ id: 'r1', status: 'completed' }],
    })
    expect(result.records[0]).toEqual({ id: 'r1', status: 'Success' })
  })

  test('an anonymous grid on the same feed keeps the raw word', () => {
    // The rows gate still requires a NAMED source: an author pointing their own
    // grid at this feed has not opted into the console's vocabulary.
    const result = parseSystemEnvelope(RUNS, undefined, {
      items: [{ id: 'r1', status: 'completed' }],
    })
    expect(result.records[0]).toEqual({ id: 'r1', status: 'completed' })
  })

  test('the drawer’s detail read speaks the same vocabulary, with no source id to gate on', () => {
    const record = parseSystemDetailEnvelope(RUN_DETAIL, { id: 'r1', status: 'failed' })
    expect(record).toEqual({ id: 'r1', status: 'Failed' })
  })

  test('a run’s steps are localized too, at their own depth', () => {
    const record = parseSystemDetailEnvelope(RUN_DETAIL, {
      id: 'r1',
      status: 'completed-with-errors',
      steps: [
        { name: 'fetch', status: 'completed' },
        { name: 'save', status: 'failed' },
      ],
    })
    expect(record).toEqual({
      id: 'r1',
      status: 'Partial',
      steps: [
        { name: 'fetch', status: 'Success' },
        { name: 'save', status: 'Failed' },
      ],
    })
  })

  test('a status the map does not name survives verbatim', () => {
    // A word the engine does not emit today. Should one appear, the console must
    // show it as it arrived rather than invent a label and put a third spelling on
    // screen.
    const record = parseSystemDetailEnvelope(RUN_DETAIL, {
      id: 'r1',
      status: 'quarantined',
      steps: [{ name: 'fetch', status: 'quarantined' }],
    })
    expect(record).toEqual({
      id: 'r1',
      status: 'quarantined',
      steps: [{ name: 'fetch', status: 'quarantined' }],
    })
  })

  test('a non-object element of steps is left exactly as it arrived', () => {
    const record = parseSystemDetailEnvelope(RUN_DETAIL, {
      id: 'r1',
      steps: ['fetch', null],
    })
    expect(record).toEqual({ id: 'r1', steps: ['fetch', null] })
  })

  test('a detail endpoint that is not a runs read is untouched', () => {
    const source: SystemDetailSource = {
      endpoint: '/api/admin/forms/submissions/:id',
      param: 'id',
    }
    const record = parseSystemDetailEnvelope(source, { id: 's1', status: 'completed' })
    expect(record).toEqual({ id: 's1', status: 'completed' })
  })
})

/** A fetch that answers `body` to every request, recording the calls. */
const answering = (body: unknown) =>
  spyOn(globalThis, 'fetch').mockImplementation((() =>
    Promise.resolve(Response.json(body))) as unknown as typeof fetch)

describe('an island fills a detail id as one value', () => {
  let spy: ReturnType<typeof answering> | undefined
  afterEach(() => {
    spy?.mockRestore()
  })

  test('a detail id that cannot be one value is never requested and names no record', async () => {
    spy = answering({ run: { id: 1 } })
    await Promise.all(
      ['..', '.', '', 'a/b', 'a?b'].map((id) =>
        expect(
          fetchSystemDetailEndpoint(RUN_DETAIL, id, new AbortController().signal)
        ).rejects.toMatchObject({
          cause: { status: 404 },
        })
      )
    )
    expect(spy).not.toHaveBeenCalled()
  })

  test('a detail id is one encoded segment of the declared endpoint', async () => {
    spy = answering({ id: 'a b' })
    await fetchSystemDetailEndpoint(RUN_DETAIL, 'a b', new AbortController().signal)
    expect(spy?.mock.calls[0]?.[0]).toBe('/api/admin/automations/runs/a%20b')
  })
})
