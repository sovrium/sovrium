/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { packageManagerOfExecPath } from './package-manager-install'

describe('packageManagerOfExecPath', () => {
  test('recognises a Homebrew Cellar path, whatever its prefix or case', () => {
    expect(packageManagerOfExecPath('/opt/homebrew/Cellar/sovrium/0.40.0/bin/sovrium')).toBe(
      'homebrew'
    )
    expect(packageManagerOfExecPath('/OPT/HOMEBREW/CELLAR/SOVRIUM/0.40.0/bin/sovrium')).toBe(
      'homebrew'
    )
  })

  test('recognises a Scoop path with Windows separators', () => {
    expect(
      packageManagerOfExecPath('C:\\Users\\a\\scoop\\apps\\sovrium\\current\\sovrium.exe')
    ).toBe('scoop')
  })

  test('answers undefined for another formula or any other location', () => {
    expect(packageManagerOfExecPath('/opt/homebrew/Cellar/other/1.0/bin/sovrium')).toBeUndefined()
    expect(packageManagerOfExecPath('/home/a/.sovrium/bin/sovrium')).toBeUndefined()
  })
})
