/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isWordSearchValue,
  parseWordSearchQuery,
  searchWords,
  wordSearchFields,
  wordSearchValue,
} from './word-search-service'

describe('searchWords', () => {
  test('cuts on every character that is not a letter or a digit, lower-cased', () => {
    expect(searchWords('user_id=4821')).toEqual(['user', 'id', '4821'])
    expect(searchWords('Connection refused by 10.0.0.12:6379')).toEqual([
      'connection',
      'refused',
      'by',
      '10',
      '0',
      '0',
      '12',
      '6379',
    ])
  })

  test('keeps accented letters inside their word', () => {
    expect(searchWords('Müller café')).toEqual(['müller', 'café'])
  })

  test('yields nothing for punctuation only', () => {
    expect(searchWords('*** -- ()')).toEqual([])
  })
})

describe('parseWordSearchQuery', () => {
  test('bare words are prefix terms', () => {
    expect(parseWordSearchQuery('lock waiting')).toEqual([
      { kind: 'prefix', word: 'lock' },
      { kind: 'prefix', word: 'waiting' },
    ])
  })

  test('a quoted span is one phrase of whole words', () => {
    expect(parseWordSearchQuery('"Connection REFUSED" port')).toEqual([
      { kind: 'phrase', words: ['connection', 'refused'] },
      { kind: 'prefix', word: 'port' },
    ])
    expect(parseWordSearchQuery('"10.0.0.12"')).toEqual([
      { kind: 'phrase', words: ['10', '0', '0', '12'] },
    ])
  })

  test('an unpaired quote is a separator', () => {
    expect(parseWordSearchQuery('"unbalanced')).toEqual([{ kind: 'prefix', word: 'unbalanced' }])
    expect(parseWordSearchQuery('"a" "b')).toEqual([
      { kind: 'phrase', words: ['a'] },
      { kind: 'prefix', word: 'b' },
    ])
  })

  test('operators of full-text engines are plain words or separators', () => {
    expect(parseWordSearchQuery('NEAR(timeout refused)')).toEqual([
      { kind: 'prefix', word: 'near' },
      { kind: 'prefix', word: 'timeout' },
      { kind: 'prefix', word: 'refused' },
    ])
    expect(parseWordSearchQuery('body:timeout*')).toEqual([
      { kind: 'prefix', word: 'body' },
      { kind: 'prefix', word: 'timeout' },
    ])
    expect(parseWordSearchQuery("timeout' --")).toEqual([{ kind: 'prefix', word: 'timeout' }])
  })

  test('a query with no word yields no term', () => {
    expect(parseWordSearchQuery('***')).toEqual([])
    expect(parseWordSearchQuery('""')).toEqual([])
  })
})

describe('wordSearchFields', () => {
  test('lists only the long-text fields declared fullTextSearch', () => {
    const table = {
      name: 'logs',
      fields: [
        { name: 'service', type: 'single-line-text' },
        { name: 'body', type: 'long-text', fullTextSearch: true },
        { name: 'notes', type: 'long-text' },
        { name: 'html', type: 'rich-text', fullTextSearch: true },
      ],
    }
    expect(wordSearchFields(table)).toEqual(['body'])
    expect(wordSearchFields(undefined)).toEqual([])
  })
})

describe('wordSearchValue', () => {
  test('marks a table without an id as having no SQLite mirror', () => {
    const fields = [{ name: 'body', type: 'long-text' }]
    expect(wordSearchValue({ name: 'logs', fields }, 'x').mirrored).toBe(true)
    const keyed = {
      name: 'logs',
      fields,
      primaryKey: { type: 'composite', fields: ['body', 'other'] },
    }
    expect(wordSearchValue(keyed, 'x').mirrored).toBe(false)
  })

  test('isWordSearchValue recognises only the full shape', () => {
    expect(isWordSearchValue({ query: 'a', table: 't', mirrored: true })).toBe(true)
    expect(isWordSearchValue({ query: 'a', table: 't' })).toBe(false)
    expect(isWordSearchValue('a')).toBe(false)
  })
})
