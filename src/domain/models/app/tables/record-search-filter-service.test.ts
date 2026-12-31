/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FILTER_OPERATOR_VOCABULARY } from './closed-vocabulary'
import {
  exactSearchCondition,
  SEARCH_TEXT_OPERATOR,
  typoSearchCondition,
} from './record-search-filter-service'
import { EVERY_LANGUAGE, TRANSLATED_TEXT_OPERATOR } from './translatable-query-service'
import { TYPO_SEARCH_OPERATOR } from './typo-search-service'
import type { App, Table } from '@/domain/models/app'

const documents = {
  id: 1,
  name: 'documents',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'status', type: 'single-select', options: ['open'] },
  ],
} as unknown as Table

const articles = {
  id: 2,
  name: 'articles',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'body', type: 'long-text', fullTextSearch: true },
  ],
} as unknown as Table

const app = { name: 'app', tables: [documents, articles] } as unknown as App
const everything = (columns: readonly string[]) => columns

describe('exactSearchCondition', () => {
  test('matches a substring of every readable text-shaped column', () => {
    expect(
      exactSearchCondition({ app, table: documents, term: 'mars', visible: everything })
    ).toEqual({
      or: [
        { field: 'title', operator: SEARCH_TEXT_OPERATOR, value: 'mars' },
        { field: 'status', operator: SEARCH_TEXT_OPERATOR, value: 'mars' },
      ],
    })
  })

  test('searches only the fields declared for word search, and none the reader may not read', () => {
    const condition = exactSearchCondition({
      app,
      table: articles,
      term: 'airtable',
      visible: () => [],
    })
    expect(condition).toEqual({ or: [] })
  })
})

describe('SEARCH_TEXT_OPERATOR', () => {
  test('is no operator a caller may name in a filter', () => {
    expect(FILTER_OPERATOR_VOCABULARY.terms).not.toContain(SEARCH_TEXT_OPERATOR)
  })

  test('reads every language of a translatable field', () => {
    const products = {
      id: 3,
      name: 'products',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', translatable: true }],
    } as unknown as Table
    const translated = {
      name: 'app',
      languages: { default: 'en' },
      tables: [products],
    } as unknown as App
    expect(
      exactSearchCondition({ app: translated, table: products, term: 'lin', visible: everything })
    ).toEqual({
      or: [
        {
          field: 'name',
          operator: TRANSLATED_TEXT_OPERATOR,
          value: { operator: SEARCH_TEXT_OPERATOR, value: 'lin', language: EVERY_LANGUAGE },
        },
      ],
    })
  })
})

describe('typoSearchCondition', () => {
  test('looks a corrected word up as its neighbours through the indexed readable columns', () => {
    const condition = typoSearchCondition({
      app,
      table: documents,
      term: 'facure dei',
      visible: everything,
    }) as { readonly and: readonly unknown[] }
    const [word, exact] = condition.and
    expect(word).toMatchObject({
      field: 'title',
      operator: TYPO_SEARCH_OPERATOR,
      value: { table: 'documents', columns: ['title'], gate: { kind: 'table' } },
    })
    expect((word as { value: { neighbours: string[] } }).value.neighbours).toContain('facture')
    expect(exact).toEqual({
      or: [{ field: 'title', operator: SEARCH_TEXT_OPERATOR, value: 'dei' }],
    })
  })

  test('matches every word exactly once the budget is spent', () => {
    expect(
      typoSearchCondition({ app, table: documents, term: 'facure', visible: everything }, 10)
    ).toEqual({
      and: [{ or: [{ field: 'title', operator: SEARCH_TEXT_OPERATOR, value: 'facure' }] }],
    })
  })

  test('uses the word index of a table declaring fullTextSearch fields', () => {
    const condition = typoSearchCondition({
      app,
      table: articles,
      term: 'airtabel',
      visible: everything,
    }) as { readonly and: readonly { readonly value?: { readonly gate?: unknown } }[] }
    expect(condition.and[0]?.value?.gate).toEqual({ kind: 'fields', fields: ['body'] })
    // A quoted phrase is never corrected: it matches as the word search matches a phrase.
    const quoted = typoSearchCondition({
      app,
      table: articles,
      term: '"move fast" airtabel',
      visible: everything,
    }) as { readonly and: readonly { readonly or?: readonly { readonly value?: unknown }[] }[] }
    expect(quoted.and[0]?.or?.[0]?.value).toMatchObject({ query: '"move fast"' })
  })

  test('makes no second try for short words, an outside table, or a table without id', () => {
    expect(
      typoSearchCondition({ app, table: documents, term: 'zq', visible: everything })
    ).toBeUndefined()
    const outside = { ...documents, source: { connection: 'erp' } } as unknown as Table
    expect(
      typoSearchCondition({ app, table: outside, term: 'facure', visible: everything })
    ).toBeUndefined()
    const keyed = {
      ...documents,
      primaryKey: { type: 'composite', fields: ['title', 'status'] },
    } as unknown as Table
    expect(
      typoSearchCondition({ app, table: keyed, term: 'facure', visible: everything })
    ).toBeUndefined()
  })

  test('matches nothing when the reader may read no searched column', () => {
    expect(
      typoSearchCondition({ app, table: documents, term: 'facure', visible: () => [] })
    ).toEqual({ or: [] })
  })
})
