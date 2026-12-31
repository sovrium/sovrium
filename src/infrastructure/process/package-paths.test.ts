/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isBunfsPath, isCompiled } from './package-paths'

describe('isBunfsPath', () => {
  test('recognises the POSIX virtual root of a compiled binary', () => {
    expect(isBunfsPath('/$bunfs/root')).toBe(true)
    expect(isBunfsPath('/$bunfs/root/sovrium')).toBe(true)
  })

  test('recognises the Windows virtual root, backslash spelling', () => {
    expect(isBunfsPath('B:\\~BUN\\root')).toBe(true)
    expect(isBunfsPath('B:\\~BUN\\root\\sovrium.exe')).toBe(true)
  })

  test('recognises the Windows virtual root, forward-slash spelling', () => {
    expect(isBunfsPath('B:/~BUN/root')).toBe(true)
    expect(isBunfsPath('B:/~BUN/root/chunk-abc123.js')).toBe(true)
  })

  test('recognises a Windows virtual path behind an NT prefix', () => {
    expect(isBunfsPath('\\\\?\\B:\\~BUN\\root')).toBe(true)
  })

  test('rejects a POSIX source-tree path', () => {
    expect(isBunfsPath('/Users/x/sovrium/src/infrastructure/process')).toBe(false)
  })

  test('rejects a bundled dist path', () => {
    expect(isBunfsPath('/Users/x/sovrium/dist')).toBe(false)
  })

  test('rejects a real Windows path', () => {
    expect(isBunfsPath('C:\\Users\\x\\sovrium\\src\\infrastructure\\process')).toBe(false)
    expect(isBunfsPath('C:/Users/x/sovrium/dist')).toBe(false)
  })

  test('rejects a real B: drive path that is not the virtual root', () => {
    expect(isBunfsPath('B:\\projects\\sovrium\\src')).toBe(false)
  })

  test('rejects a path that merely contains the marker', () => {
    expect(isBunfsPath('/tmp/$bunfs/root')).toBe(false)
    expect(isBunfsPath('C:\\B:\\~BUN\\root')).toBe(false)
  })
})

describe('isCompiled', () => {
  test('is false when running from the source tree', () => {
    expect(isCompiled).toBe(false)
  })
})
