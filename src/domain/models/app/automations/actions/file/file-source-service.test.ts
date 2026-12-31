/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { csvSourceOf, isWebAddress, uploadSourceOf, workbookSourceOf } from './file-source-service'

const ADDRESS = 'https://carrier.example/rounds.csv'

describe('isWebAddress', () => {
  test.each([ADDRESS, 'http://carrier.example'])('%s is fetched', (source) => {
    expect(isWebAddress(source)).toBe(true)
  })

  test.each([
    'rounds.csv',
    'data:text/csv,a',
    'HTTPS://carrier.example',
    ' https://carrier.example',
  ])('%j is a stored key, or its own bytes', (source) => {
    expect(isWebAddress(source)).toBe(false)
  })
})

describe('uploadSourceOf', () => {
  test('reads the source', () => {
    expect(uploadSourceOf({ source: ADDRESS })).toBe(ADDRESS)
    expect(uploadSourceOf({ source: 42 })).toBe('42')
  })

  test('reads nothing from an empty or missing source', () => {
    expect(uploadSourceOf({})).toBeUndefined()
    expect(uploadSourceOf({ source: null })).toBeUndefined()
    expect(uploadSourceOf({ source: { url: ADDRESS } })).toBeUndefined()
  })
})

describe('csvSourceOf', () => {
  test('reads the key, else the source', () => {
    expect(csvSourceOf({ key: 'rounds.csv', source: ADDRESS })).toBe('rounds.csv')
    expect(csvSourceOf({ source: ADDRESS })).toBe(ADDRESS)
    expect(csvSourceOf({ key: ADDRESS })).toBe(ADDRESS)
  })

  test('reads no file when the text is given, and one when that text is empty', () => {
    expect(csvSourceOf({ content: 'a,b', source: ADDRESS })).toBeUndefined()
    expect(csvSourceOf({ content: '', source: ADDRESS })).toBe(ADDRESS)
    expect(csvSourceOf({ content: null, source: ADDRESS })).toBe(ADDRESS)
  })

  test('reads nothing under an empty key', () => {
    expect(csvSourceOf({ key: null, source: ADDRESS })).toBeUndefined()
  })
})

describe('workbookSourceOf', () => {
  test('reads the source, else the key', () => {
    expect(workbookSourceOf({ source: ADDRESS, key: 'rounds.xlsx' })).toBe(ADDRESS)
    expect(workbookSourceOf({ source: '', key: ADDRESS })).toBe(ADDRESS)
    expect(workbookSourceOf({})).toBeUndefined()
  })
})
