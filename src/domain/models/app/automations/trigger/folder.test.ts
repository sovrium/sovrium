/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FolderTriggerSchema } from './folder'
import { TriggerSchema } from './trigger'

const decode = Schema.decodeUnknownSync(FolderTriggerSchema)

describe('FolderTriggerSchema', () => {
  test('accepts a folder name alone', () => {
    expect(decode({ type: 'folder', folder: 'receipts' })).toEqual({
      type: 'folder',
      folder: 'receipts',
    })
  })

  test('accepts file types in any letter case, without the dot', () => {
    expect(
      decode({ type: 'folder', folder: 'receipts', fileTypes: ['pdf', 'JPG', '7z'] }).fileTypes
    ).toEqual(['pdf', 'JPG', '7z'])
  })

  test('refuses a folder name that is a path, upper case, or a template', () => {
    for (const folder of [
      'Documents/Receipts',
      'Receipts',
      '2026-receipts',
      '{{trigger.data.x}}',
    ]) {
      expect(() => decode({ type: 'folder', folder }), folder).toThrow(
        /lower-case letters, digits and -, starts with a letter/
      )
    }
  })

  test('refuses a file type with a dot, a slash or a wildcard, saying the rule', () => {
    for (const type of ['.pdf', 'tar.gz', 'pdf/x', '*', '']) {
      expect(() => decode({ type: 'folder', folder: 'receipts', fileTypes: [type] }), type).toThrow(
        /extension without the dot/
      )
    }
  })

  test('refuses an empty fileTypes list and a missing folder', () => {
    expect(() => decode({ type: 'folder', folder: 'receipts', fileTypes: [] })).toThrow()
    expect(() => decode({ type: 'folder' })).toThrow()
  })

  test('is an arm of the trigger union', () => {
    expect(Schema.decodeSync(TriggerSchema)({ type: 'folder', folder: 'scans' })).toEqual({
      type: 'folder',
      folder: 'scans',
    })
  })
})
