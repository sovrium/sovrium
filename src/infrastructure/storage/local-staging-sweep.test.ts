/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  STAGING_ORPHAN_AGE_MS,
  sweepOrphanedStaging,
  sweepOrphanedStagingOnce,
} from './local-staging-sweep'

const OLD = '.sovrium-staging-94c1c3e6-a6eb-4c59-b5e4-99ad157886f7'
const FRESH = '.sovrium-staging-0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'

describe('sweepOrphanedStaging', () => {
  let root: string
  const now = Date.now()

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'sovrium-staging-sweep-'))
    await mkdir(join(root, 'docs'), { recursive: true })
    await writeFile(join(root, 'docs', 'brief.txt'), 'brief')
    await writeFile(join(root, 'docs', OLD), 'left behind')
    await writeFile(join(root, 'docs', FRESH), 'in progress')
    // A brief that is old too: age alone never removes a stored file.
    const longAgo = new Date(now - 2 * STAGING_ORPHAN_AGE_MS)
    await utimes(join(root, 'docs', OLD), longAgo, longAgo)
    await utimes(join(root, 'docs', 'brief.txt'), longAgo, longAgo)
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('removes a staged file older than the threshold, and nothing else', async () => {
    const removed = await sweepOrphanedStaging(root, STAGING_ORPHAN_AGE_MS, now)
    expect(removed).toEqual([`docs/${OLD}`])
    expect((await readdir(join(root, 'docs'))).toSorted()).toEqual([FRESH, 'brief.txt'].toSorted())
  })

  test('a directory that is not there holds nothing to remove', async () => {
    expect(await sweepOrphanedStaging(join(root, 'never-made'))).toEqual([])
  })
})

describe('sweepOrphanedStagingOnce', () => {
  test('sweeps a directory once per process, however often the provider is built', async () => {
    const swept: string[] = []
    const sweep = async (directory: string): Promise<readonly string[]> => {
      swept.push(directory)
      return [`docs/${OLD}`]
    }
    const directory = join(tmpdir(), 'sovrium-staging-once')
    expect(await sweepOrphanedStagingOnce(directory, sweep)).toEqual([`docs/${OLD}`])
    expect(await sweepOrphanedStagingOnce(directory, sweep)).toEqual([])
    expect(swept).toEqual([directory])
  })
})
