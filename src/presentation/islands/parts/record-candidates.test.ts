/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildCandidatesUrl, selectionScope } from './record-candidates'

/** A contact link whose selection reads the deal's company: what a page carries of it. */
const selection = { offeredFor: 'deals.contact', reads: ['company'] } as const

/** The request a picker sends for the first page, its query decoded. */
const requestOf = (
  values: Readonly<Record<string, unknown>>,
  recordId?: string | number,
  term = ''
) => {
  const url = buildCandidatesUrl({
    relatedTable: 'contacts',
    displayField: 'name',
    term,
    page: 1,
    scope: selectionScope(selection, values, recordId),
  })
  const [path = '', query = ''] = url.split('?')
  return { path, params: Object.fromEntries(new URLSearchParams(query)) }
}

describe('selectionScope: what every picker of a link reads its candidates through', () => {
  test('a link with no selection reads the related records as before', () => {
    expect(selectionScope(undefined, {})).toEqual({})
  })

  test('asks the records list for what the link offers, sending only the fields it reads', () => {
    expect(requestOf({ company: 7, name: 'Cold-chain pilot' })).toEqual({
      path: '/api/tables/contacts/records',
      params: {
        limit: '20',
        page: '1',
        offeredFor: 'deals.contact',
        values: JSON.stringify({ company: 7 }),
      },
    })
  })

  test('the row being edited is named by its id, the order left to the selection', () => {
    expect(requestOf({}, 42).params).toEqual({
      limit: '20',
      page: '1',
      offeredFor: 'deals.contact',
      recordId: '42',
    })
  })

  test('the typed term narrows within the offered records, as a filter of its own', () => {
    expect(JSON.parse(requestOf({}, 42, 'Priya').params['filter'] ?? 'null')).toEqual({
      and: [{ field: 'name', operator: 'contains', value: 'Priya' }],
    })
  })

  test('nothing of a selection beyond what it reads travels: no view, no filter', () => {
    expect(JSON.stringify(requestOf({ company: 7 }))).not.toMatch(/view|\$record|\$currentUser/)
  })
})

/** What a picker that may create sends, with a condition of its author's. */
const paramsOf = (args: { readonly term: string; readonly displayField?: string }) => {
  const url = buildCandidatesUrl({
    relatedTable: 'companies',
    displayField: args.displayField,
    term: args.term,
    page: 1,
    scope: {
      names: true,
      filter: [{ field: 'archived', operator: 'eq', value: false }],
    },
  })
  return Object.fromEntries(new URLSearchParams(url.split('?')[1]))
}

describe('names: a picker that may create asks who has the name typed', () => {
  test('the term travels as the name asked for, the author conditions beside it', () => {
    const params = paramsOf({ term: ' Nordic: Timber ', displayField: 'name' })

    expect(params['named']).toBe('name:Nordic: Timber')
    expect(params['filter']).toContain('archived')
    expect(params['filter']).not.toContain('contains')
  })

  test('nothing is asked before a term is typed, nor of a link that shows no field', () => {
    expect(paramsOf({ term: ' ', displayField: 'name' })['named']).toBeUndefined()
    expect(paramsOf({ term: 'Nordic' })['named']).toBeUndefined()
  })
})
