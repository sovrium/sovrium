/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import { configTypesProgramInput } from './build-types'

/** The files the program starts from, relative to the repository. */
const startingFiles = (): readonly string[] =>
  configTypesProgramInput().rootNames.map((file) => relative(REPO_ROOT, file).replaceAll('\\', '/'))

describe('configTypesProgramInput', () => {
  test(
    'starts from src/index.ts and the ambient declarations, and from nothing else',
    () => {
      const [entry, ...others] = startingFiles()
      expect(entry).toBe('src/index.ts')
      // One of the ambient files, so an empty list cannot pass for a short one.
      expect(others).toContain('src/docs/docs-fragments.d.ts')
      // A spec, a script or a unit test here means the whole repository is
      // loaded again, which needs about twice the memory.
      expect(others.filter((file) => !/^src\/.*\.d\.ts$/.test(file))).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
