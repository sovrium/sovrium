/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isAnsweredWhole, tableAnswersFor } from './table-answers'
import type { CallerTableView, ReadTableAsCaller } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'

const allotments = {
  name: 'allotments',
  tables: [
    {
      id: 1,
      name: 'plots',
      fields: [
        { id: 1, name: 'plot', type: 'single-line-text' },
        { id: 2, name: 'rent_state', type: 'single-line-text' },
      ],
    },
  ],
} as unknown as App
const signedIn = { ...allotments, auth: { strategies: [{ type: 'emailAndPassword' }] } } as App
const mounted = { ...allotments, mountBasePath: '/_admin' } as App
const [plots] = allotments.tables!

const answering = (names: readonly string[], more: object = {}, kept: readonly string[] = []) =>
  ({
    views: [],
    permissionMap: {
      table: { read: true, create: false, update: false, delete: false },
      fields: Object.fromEntries(
        names.map((name) => [name, { read: true, write: !kept.includes(name) }])
      ),
    },
    ...more,
  }) as unknown as CallerTableView

const read = (async () => answering([])) as ReadTableAsCaller

describe('tableAnswersFor', () => {
  test('a page asks for its reader, in an app with sign-in and in one without', () => {
    expect(tableAnswersFor(signedIn, { readTableAsCaller: read })).toBe(read)
    expect(tableAnswersFor(allotments, { readTableAsCaller: read })).toBe(read)
  })

  test('a mounted console, and a render with no reader, name a table as declared', () => {
    expect(tableAnswersFor(mounted, { readTableAsCaller: read })).toBeUndefined()
    expect(tableAnswersFor(allotments, undefined)).toBeUndefined()
  })
})

describe('isAnsweredWhole', () => {
  const both = ['plot', 'rent_state']

  test('where the visitor of an app with no sign-in reads every field', () => {
    expect(isAnsweredWhole(allotments, plots!, answering(both))).toBe(true)
    expect(isAnsweredWhole(allotments, plots!, answering(['plot']))).toBe(false)
  })

  test('not where she reads a field she may not write', () => {
    expect(isAnsweredWhole(allotments, plots!, answering(both, {}, ['rent_state']))).toBe(false)
  })

  test('not where the table, or the view it is read through, refuses her', () => {
    const throughView = answering(both, { boundView: { fields: ['plot'] } })
    expect(isAnsweredWhole(allotments, plots!, throughView, 'to-rent')).toBe(true)
    expect(isAnsweredWhole(allotments, plots!, answering(both), 'reminders')).toBe(false)
    expect(isAnsweredWhole(allotments, plots!, answering(both, { refused: true }))).toBe(false)
    const noMap = answering(both, { permissionMap: undefined })
    expect(isAnsweredWhole(allotments, plots!, noMap)).toBe(false)
  })

  test('never in an app with sign-in, whose readers carry their own answer', () => {
    expect(isAnsweredWhole(signedIn, plots!, answering(both))).toBe(false)
  })
})
