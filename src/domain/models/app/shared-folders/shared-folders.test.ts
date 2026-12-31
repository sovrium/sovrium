/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { isSharedFolderPath, SharedFoldersSchema } from './shared-folders'

const decode = Schema.decodeUnknownExit(SharedFoldersSchema)

describe('isSharedFolderPath', () => {
  test('accepts a sibling folder reached with ..', () => {
    // GIVEN: the brand kit two levels up, beside the apps folder
    // WHEN: its path is checked
    // THEN: it has the shape of a shared folder entry
    expect(isSharedFolderPath('../../brand-kit')).toBe(true)
    expect(isSharedFolderPath('../shared/config')).toBe(true)
  })

  test('refuses an absolute path, a home path and a drive letter', () => {
    // GIVEN: paths that would mean something different on another checkout
    // WHEN: each is checked
    // THEN: none has the shape of a shared folder entry
    expect(isSharedFolderPath('/srv/brand-kit')).toBe(false)
    expect(isSharedFolderPath('~/brand-kit')).toBe(false)
    expect(isSharedFolderPath('C:/brand-kit')).toBe(false)
  })

  test('refuses a backslash, an empty segment and an empty path', () => {
    // GIVEN: malformed paths
    // WHEN: each is checked
    // THEN: none has the shape of a shared folder entry
    expect(isSharedFolderPath('..\\brand-kit')).toBe(false)
    expect(isSharedFolderPath('..//brand-kit')).toBe(false)
    expect(isSharedFolderPath('../brand-kit/')).toBe(false)
    expect(isSharedFolderPath('')).toBe(false)
  })
})

describe('SharedFoldersSchema', () => {
  test('decodes a list of relative folders unchanged', () => {
    // GIVEN: the crm app listing the brand kit and the shared config
    const folders = ['../../brand-kit', '../../shared']

    // WHEN: the list is decoded
    const result = decode(folders)

    // THEN: it is accepted as written
    expect(result._tag).toBe('Success')
  })

  test('refuses an empty list', () => {
    // GIVEN: a list naming no folder
    // WHEN: it is decoded
    // THEN: it is refused: an empty list states nothing
    expect(decode([])._tag).toBe('Failure')
  })

  test('refuses a list holding an absolute folder', () => {
    // GIVEN: a list whose second entry is absolute
    // WHEN: it is decoded
    // THEN: it is refused
    expect(decode(['../../brand-kit', '/etc'])._tag).toBe('Failure')
  })
})
