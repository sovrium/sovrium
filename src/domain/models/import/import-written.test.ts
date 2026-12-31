/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { importWrittenSchema } from './import-written'

const decode = (value: unknown): string =>
  Schema.decodeUnknownResult(importWrittenSchema, { onExcessProperty: 'error' })(value)._tag

const WRITTEN = {
  config: 'app.yaml',
  sidecars: [],
  importLines: [],
  seedFiles: ['seed/import/contacts.yaml'],
  assets: 0,
  gitignore: ['seed/import/'],
  unchanged: false,
}

describe('importWrittenSchema', () => {
  test('names each file the import created beside the config', () => {
    expect(decode({ ...WRITTEN, files: ['config/tables/contacts.yaml'] })).toBe('Success')
  })

  test('reads a write that created no file', () => {
    expect(decode(WRITTEN)).toBe('Success')
  })

  test('reads a write that left the root file as it was', () => {
    const { config: _, ...rest } = WRITTEN
    expect(decode({ ...rest, files: ['config/tables.yaml'] })).toBe('Success')
  })

  test('refuses a file named by anything but its path', () => {
    expect(decode({ ...WRITTEN, files: [{ file: 'config/tables/contacts.yaml' }] })).toBe('Failure')
  })
})
