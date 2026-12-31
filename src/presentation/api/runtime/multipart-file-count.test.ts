/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createFileCount, fieldOfPart, parseIndexedKey } from './multipart-file-count'

describe('parseIndexedKey', () => {
  test('reads the field and the position of an indexed name, and no other', () => {
    expect(parseIndexedKey('photos[12]')).toEqual({ field: 'photos', index: 12 })
    for (const name of ['photos', 'photos[]', 'photos[a]', '[0]', 'photos[0][1]']) {
      expect(parseIndexedKey(name)).toBeUndefined()
    }
  })
})

describe('fieldOfPart', () => {
  test('is the field of an indexed name, and any other name itself', () => {
    expect(fieldOfPart('photos[0]')).toBe('photos')
    expect(fieldOfPart('photos')).toBe('photos')
    expect(fieldOfPart('photos[]')).toBe('photos[]')
  })
})

describe('createFileCount', () => {
  test('takes as many files as the field does, whichever way they are named', () => {
    const next = createFileCount(new Map([['photos', 3]]))
    expect(next('photos')).toBeUndefined()
    expect(next('photos[0]')).toBeUndefined()
    // The same position twice is two files.
    expect(next('photos[0]')).toBeUndefined()
    expect(next('photos[1]')).toEqual({ kind: 'field-full', field: 'photos', takes: 3 })
  })

  test('counts each field on its own', () => {
    const next = createFileCount(
      new Map([
        ['portrait', 1],
        ['photos', 2],
      ])
    )
    expect(next('portrait')).toBeUndefined()
    expect(next('photos')).toBeUndefined()
    expect(next('portrait')).toEqual({ kind: 'field-full', field: 'portrait', takes: 1 })
  })

  test('refuses a file under a name that takes none, without repeating the name', () => {
    const next = createFileCount(new Map([['photos', 3]]))
    expect(next('constructor')).toEqual({ kind: 'undeclared-file' })
    expect(next('extra[0]')).toEqual({ kind: 'undeclared-file' })
  })
})
