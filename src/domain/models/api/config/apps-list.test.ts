/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppsListEntrySchema, decodeAppsList, folderNameOf } from './apps-list'

const entry = (overrides: Record<string, unknown> = {}) => ({
  id: 'k3d9',
  folder: '/Users/marie/Sovrium/Invoices',
  name: 'Invoices',
  ...overrides,
})

const decodes = (value: unknown): boolean =>
  Schema.decodeUnknownOption(AppsListEntrySchema)(value)._tag === 'Some'

describe('AppsListEntrySchema', () => {
  test('accepts an id of letters, digits, "-" and "_", up to 64', () => {
    expect(decodes(entry({ id: 'a-B_9' }))).toBe(true)
    expect(decodes(entry({ id: 'x'.repeat(64) }))).toBe(true)
    expect(decodes(entry({ id: 'x'.repeat(65) }))).toBe(false)
    expect(decodes(entry({ id: 'has space' }))).toBe(false)
    expect(decodes(entry({ id: '' }))).toBe(false)
  })

  test('accepts an absolute folder only, on POSIX or Windows', () => {
    expect(decodes(entry({ folder: 'C:\\Users\\marie\\Invoices' }))).toBe(true)
    expect(decodes(entry({ folder: '\\\\server\\share\\Invoices' }))).toBe(true)
    expect(decodes(entry({ folder: 'Invoices' }))).toBe(false)
    expect(decodes(entry({ folder: '../Invoices' }))).toBe(false)
  })

  test('refuses an empty name', () => {
    expect(decodes(entry({ name: '' }))).toBe(false)
  })
})

describe('decodeAppsList', () => {
  test('serves every valid entry, in order', () => {
    const list = decodeAppsList({
      version: 1,
      apps: [entry(), entry({ id: 'b2', name: 'Bakery' })],
    })
    expect(list?.apps.map((app) => app.id)).toEqual(['k3d9', 'b2'])
    expect(list?.skipped).toEqual([])
  })

  test('skips a malformed entry alone, by its position', () => {
    const list = decodeAppsList({
      version: 1,
      apps: [entry({ folder: 'relative' }), entry({ id: 'b2' }), 'not an object'],
    })
    expect(list?.apps.map((app) => app.id)).toEqual(['b2'])
    expect(list?.skipped).toEqual([0, 2])
  })

  test('keeps an id for its first entry and skips a later one', () => {
    const list = decodeAppsList({ version: 1, apps: [entry(), entry({ folder: '/other' })] })
    expect(list?.apps).toHaveLength(1)
    expect(list?.apps[0]?.folder).toBe('/Users/marie/Sovrium/Invoices')
    expect(list?.skipped).toEqual([1])
  })

  test('serves nothing from a file that is not a version 1 list', () => {
    expect(decodeAppsList({ version: 2, apps: [] })).toBeUndefined()
    expect(decodeAppsList({ apps: [entry()] })).toBeUndefined()
    expect(decodeAppsList([entry()])).toBeUndefined()
    expect(decodeAppsList(undefined)).toBeUndefined()
  })
})

describe('folderNameOf', () => {
  test('answers the last part of a folder, never the path', () => {
    expect(folderNameOf('/Users/marie/Sovrium/Boulangerie 2027')).toBe('Boulangerie 2027')
    expect(folderNameOf('/Users/marie/Sovrium/Invoices/')).toBe('Invoices')
    expect(folderNameOf('C:\\Users\\marie\\Garage')).toBe('Garage')
  })
})
