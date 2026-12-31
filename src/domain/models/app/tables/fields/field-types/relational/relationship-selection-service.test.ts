/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  currentUserFieldNames,
  addedKeys,
  comparedFieldNames,
  recordFieldNames,
  recordReferenceOf,
  selectionEntryOf,
  selectionMetaOf,
  selectionOf,
  withCurrentUserAsId,
  withRecordValues,
} from './relationship-selection-service'

const contactOfDeal = {
  and: [
    { field: 'company', operator: 'equals', value: '$record.company' },
    { or: [{ field: 'role', operator: 'equals', value: 'buyer' }] },
  ],
}

describe('selectionOf', () => {
  test('reads a view and a filter, and nothing from a field without one', () => {
    expect(selectionOf({ selection: { view: 'active', filter: contactOfDeal } })).toEqual({
      view: 'active',
      filter: contactOfDeal,
    })
    expect(selectionOf({ selection: {} })).toEqual({})
    expect(selectionOf({ name: 'company' })).toBeUndefined()
  })
})

describe('the fields a filter names', () => {
  test('compares related fields and reads record fields, each once', () => {
    expect(comparedFieldNames(contactOfDeal)).toEqual(['company', 'role'])
    expect(recordFieldNames(contactOfDeal)).toEqual(['company'])
    expect(recordFieldNames(undefined)).toEqual([])
    expect(recordReferenceOf('$record.')).toBeUndefined()
    expect(recordReferenceOf('$currentUser.id')).toBeUndefined()
  })
})

/** The deals table's field types: `company` is a link. */
const typeOf = (name: string) => (name === 'company' ? 'relationship' : 'single-line-text')

describe('withRecordValues', () => {
  test('reads the record as the write leaves it, a key sent as text typed as a number', () => {
    expect(withRecordValues(contactOfDeal, { company: '7' }, typeOf)).toEqual({
      and: [
        { field: 'company', operator: 'equals', value: 7 },
        { or: [{ field: 'role', operator: 'equals', value: 'buyer' }] },
      ],
    })
  })

  test('a condition on a blank field matches no record', () => {
    const leaf = { field: 'company', operator: 'equals', value: '$record.company' }
    expect(withRecordValues(leaf, {}, typeOf)).toEqual({ or: [] })
    expect(withRecordValues(leaf, { company: '' }, typeOf)).toEqual({ or: [] })
    expect(withRecordValues(leaf, { company: [] }, typeOf)).toEqual({ or: [] })
  })

  test('a text value is kept as written, however it is shaped', () => {
    const leaf = { field: 'name', operator: 'equals', value: '$record.title' }
    const shaped = "x' OR '1'='1"
    expect(withRecordValues(leaf, { title: shaped }, typeOf)).toEqual({ ...leaf, value: shaped })
    expect(withRecordValues(leaf, { title: '42' }, typeOf)).toEqual({ ...leaf, value: '42' })
  })
})

describe('addedKeys', () => {
  test('only the keys the record does not hold already', () => {
    expect(addedKeys(['1', '2', '2'], ['1'])).toEqual(['2'])
    expect(addedKeys(['1'], ['1'])).toEqual([])
  })
})

describe('withCurrentUserAsId', () => {
  test('reads a bare $currentUser as her id, in a list and in a group alike', () => {
    expect(
      withCurrentUserAsId({
        or: [
          { field: 'owner', operator: 'equals', value: '$currentUser' },
          { field: 'team', operator: 'in', value: ['$currentUser', 'u9'] },
          { field: 'name', operator: 'isEmpty' },
        ],
      })
    ).toEqual({
      or: [
        { field: 'owner', operator: 'equals', value: '$currentUser.id' },
        { field: 'team', operator: 'in', value: ['$currentUser.id', 'u9'] },
        { field: 'name', operator: 'isEmpty' },
      ],
    })
  })
})

describe('selectionMetaOf', () => {
  test('carries the read to ask and the record fields read, never the filter', () => {
    const field = {
      name: 'contact',
      type: 'relationship',
      relatedTable: 'contacts',
      selection: {
        view: 'active',
        filter: {
          and: [
            { field: 'company', operator: 'equals', value: '$record.company' },
            { field: 'owner', operator: 'equals', value: '$currentUser' },
          ],
        },
      },
    }
    expect(selectionMetaOf('deals', field)).toEqual({
      offeredFor: 'deals.contact',
      reads: ['company'],
    })
    expect(selectionMetaOf('deals', { ...field, selection: undefined })).toBeUndefined()
    expect(selectionMetaOf('deals', { ...field, relationType: 'one-to-many' })).toBeUndefined()
    expect(selectionEntryOf('deals', field)).toEqual({
      selection: { offeredFor: 'deals.contact', reads: ['company'] },
    })
    expect(selectionEntryOf('deals', { ...field, selection: undefined })).toEqual({})
  })
})

describe('currentUserFieldNames', () => {
  test('names each field compared with her, or her id, once', () => {
    const filter = {
      or: [
        { field: 'owner', operator: 'equals', value: '$currentUser' },
        { field: 'team', operator: 'contains', value: ['$currentUser.id'] },
        { field: 'owner', operator: 'notEquals', value: '$currentUser' },
        { field: 'email', operator: 'equals', value: '$currentUser.email' },
        { field: 'name', operator: 'equals', value: 'Acme' },
      ],
    }
    expect(currentUserFieldNames(filter)).toEqual(['owner', 'team'])
    expect(currentUserFieldNames(undefined)).toEqual([])
  })
})
