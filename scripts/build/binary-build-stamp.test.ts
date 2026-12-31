/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { binaryInputKeys } from './binary-build-stamp'

/**
 * The fingerprint's keys are hashed, so a Windows spelling that survived would
 * give one source tree two fingerprints and every Windows run a stale binary.
 * `join` keeps a backslash segment intact on POSIX, which is what lets these
 * Windows spellings reach the key function on the machine the suite runs on.
 */
describe('binaryInputKeys', () => {
  const root = '/repo'

  test('folds Windows and mixed separators to forward slashes', () => {
    expect(
      binaryInputKeys(root, [
        join(root, 'src\\presentation\\render\\page.tsx'),
        join(root, 'src/infrastructure\\css/compiler.ts'),
        join(root, 'package.json'),
      ])
    ).toEqual([
      'package.json',
      'src/infrastructure/css/compiler.ts',
      'src/presentation/render/page.tsx',
    ])
  })

  test('gives the same keys, in the same order, for either spelling of one tree', () => {
    const posix = ['src/a/b.ts', 'src/c.ts'].map((path) => join(root, path))
    const windows = ['src\\a\\b.ts', 'src\\c.ts'].map((path) => join(root, path))
    expect(binaryInputKeys(root, windows)).toEqual(binaryInputKeys(root, posix))
  })
})
