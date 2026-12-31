/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sameFormOf, samePageOf } from './edit-operation-same-screen-service'
import type { ScreenPart } from './edit-operation-screen-parts-service'

const SIGNED_IN = { require: 'authenticated', redirectTo: '/login' }

const page = (
  path: string,
  components: readonly unknown[],
  access?: Readonly<Record<string, unknown>>
): ScreenPart => ({
  name: path.slice(1),
  path,
  display: path.slice(1),
  shown: [],
  shows: new Map(),
  components,
  raw: { name: path.slice(1), path, ...(access === undefined ? {} : { access }), components },
})

const form = (path: string, table: string, access?: Readonly<Record<string, unknown>>) => ({
  ...page(path, []),
  raw: {
    name: path.slice(1),
    path,
    submitTo: { table },
    ...(access === undefined ? {} : { access }),
  },
})

const list = { type: 'table', dataSource: { table: 'suppliers' } }
const board = { type: 'kanban', dataSource: { table: 'deals' }, kanbanGroupBy: { field: 'stage' } }
const calendar = { type: 'event-calendar', dataSource: { table: 'events' }, dateField: 'starts_on' }

describe('samePageOf', () => {
  test('finds a page of its own holding the same list, for signed-in people', () => {
    const pages = [page('/suppliers', [list], SIGNED_IN)]
    expect(samePageOf(pages, list, false)?.path).toBe('/suppliers')
  })

  test('a list beside other components on a page is not a page of its own', () => {
    const pages = [page('/home', [{ type: 'heading', content: 'Hi' }, list], SIGNED_IN)]
    expect(samePageOf(pages, list, false)).toBeUndefined()
  })

  test('another pattern or another kind of thing is another page', () => {
    const pages = [page('/suppliers', [list], SIGNED_IN)]
    expect(
      samePageOf(pages, { ...board, dataSource: { table: 'suppliers' } }, false)
    ).toBeUndefined()
    expect(
      samePageOf(pages, { type: 'table', dataSource: { table: 'clients' } }, false)
    ).toBeUndefined()
  })

  test('a filtered list is not the same page', () => {
    const filtered = { type: 'table', dataSource: { table: 'suppliers', filter: { and: [] } } }
    expect(samePageOf([page('/active', [filtered], SIGNED_IN)], list, false)).toBeUndefined()
  })

  test('a board on another detail, or a calendar on another date, is another page', () => {
    const pages = [page('/deals', [board], SIGNED_IN), page('/events', [calendar], SIGNED_IN)]
    expect(samePageOf(pages, board, false)?.path).toBe('/deals')
    expect(
      samePageOf(pages, { ...board, kanbanGroupBy: { field: 'owner' } }, false)
    ).toBeUndefined()
    expect(samePageOf(pages, calendar, false)?.path).toBe('/events')
    expect(samePageOf(pages, { ...calendar, dateField: 'ends_on' }, false)).toBeUndefined()
  })

  test('the audience must agree: signed-in people or anyone', () => {
    const open = [page('/suppliers', [list])]
    const closed = [page('/suppliers', [list], SIGNED_IN)]
    expect(samePageOf(open, list, true)?.path).toBe('/suppliers')
    expect(samePageOf(open, list, false)).toBeUndefined()
    expect(samePageOf(closed, list, true)).toBeUndefined()
  })
})

describe('sameFormOf', () => {
  test('finds a form adding the same kind of thing, for the same people', () => {
    const forms = [form('/new-supplier', 'suppliers', { require: 'authenticated' })]
    expect(sameFormOf(forms, 'suppliers', false)?.path).toBe('/new-supplier')
    expect(sameFormOf(forms, 'suppliers', true)).toBeUndefined()
    expect(sameFormOf(forms, 'clients', false)).toBeUndefined()
  })
})
