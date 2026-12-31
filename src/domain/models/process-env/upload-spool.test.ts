/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_UPLOAD_SPOOL_MAX_BYTES,
  readUploadSpoolMaxBytes,
  uploadSpoolDirOf,
  uploadSpoolMaxBytes,
} from './upload-spool'

describe('UPLOAD_SPOOL_MAX_BYTES', () => {
  test('unset or blank is 512 MiB', () => {
    expect(DEFAULT_UPLOAD_SPOOL_MAX_BYTES).toBe(512 * 1024 * 1024)
    expect(readUploadSpoolMaxBytes({})).toEqual({ kind: 'cap', bytes: 536_870_912 })
    expect(readUploadSpoolMaxBytes({ UPLOAD_SPOOL_MAX_BYTES: '  ' })).toEqual({
      kind: 'cap',
      bytes: 536_870_912,
    })
  })

  test('a whole number above zero is the cap', () => {
    expect(readUploadSpoolMaxBytes({ UPLOAD_SPOOL_MAX_BYTES: '1048576' })).toEqual({
      kind: 'cap',
      bytes: 1_048_576,
    })
    expect(uploadSpoolMaxBytes({ UPLOAD_SPOOL_MAX_BYTES: '1048576' })).toBe(1_048_576)
  })

  test('a value that is no cap is refused, naming the variable and the value', () => {
    for (const raw of ['0', '-5', '1.5', '512MiB', 'Infinity']) {
      const read = readUploadSpoolMaxBytes({ UPLOAD_SPOOL_MAX_BYTES: raw })
      expect(read.kind).toBe('invalid')
      if (read.kind === 'invalid') {
        expect(read.message).toContain('UPLOAD_SPOOL_MAX_BYTES')
        expect(read.message).toContain(`"${raw}"`)
      }
    }
    expect(uploadSpoolMaxBytes({ UPLOAD_SPOOL_MAX_BYTES: '0' })).toBe(536_870_912)
  })
})

describe('UPLOAD_SPOOL_DIR', () => {
  test('unset or blank names no directory', () => {
    expect(uploadSpoolDirOf({})).toBeUndefined()
    expect(uploadSpoolDirOf({ UPLOAD_SPOOL_DIR: ' ' })).toBeUndefined()
  })

  test('a path is the directory', () => {
    expect(uploadSpoolDirOf({ UPLOAD_SPOOL_DIR: '/srv/uploads-in-flight' })).toBe(
      '/srv/uploads-in-flight'
    )
  })
})
