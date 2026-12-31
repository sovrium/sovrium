/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { InstallUsageReader } from '@/application/ports/services/install-usage-reader'
import { InstallUsageReaderLive, treeSize } from './install-usage-reader-live'

const run = <A, E>(program: Effect.Effect<A, E, InstallUsageReader>) =>
  Effect.runPromise(program.pipe(Effect.provide(InstallUsageReaderLive)))

describe('InstallUsageReaderLive', () => {
  let scratch = ''
  beforeEach(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'sovrium-usage-reader-'))
  })
  afterEach(async () => {
    await rm(scratch, { recursive: true, force: true })
  })

  test('filesBytes sums the files that exist and counts a missing one as 0', async () => {
    await writeFile(join(scratch, 'a.db'), Buffer.alloc(100))
    const bytes = await run(
      Effect.flatMap(Effect.service(InstallUsageReader), (reader) =>
        reader.filesBytes([join(scratch, 'a.db'), join(scratch, 'a.db-wal')])
      )
    )
    expect(bytes).toBe(100)
  })

  test('treeBytes sums nested files and follows no link', async () => {
    await mkdir(join(scratch, 'storage', 'deep'), { recursive: true })
    await writeFile(join(scratch, 'storage', 'deep', 'one.pdf'), Buffer.alloc(300))
    await writeFile(join(scratch, 'storage', 'two.webp'), Buffer.alloc(50))
    await writeFile(join(scratch, 'outside.tar'), Buffer.alloc(10_000))
    await symlink(join(scratch, 'outside.tar'), join(scratch, 'storage', 'link.tar'))
    await symlink(scratch, join(scratch, 'storage', 'loop'))
    const bytes = await run(
      Effect.flatMap(Effect.service(InstallUsageReader), (reader) =>
        reader.treeBytes(join(scratch, 'storage'))
      )
    )
    expect(bytes).toBe(350)
  })

  test('treeBytes counts a missing directory as 0', async () => {
    const bytes = await run(
      Effect.flatMap(Effect.service(InstallUsageReader), (reader) =>
        reader.treeBytes(join(scratch, 'nowhere'))
      )
    )
    expect(bytes).toBe(0)
  })

  test('the walk measures one file at a time, never the whole tree at once', async () => {
    await mkdir(join(scratch, 'storage', 'a'), { recursive: true })
    await mkdir(join(scratch, 'storage', 'b'), { recursive: true })
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        writeFile(join(scratch, 'storage', i % 2 === 0 ? 'a' : 'b', `f${String(i)}`), 'x')
      )
    )
    let inFlight = 0
    let most = 0
    const total = await treeSize(join(scratch, 'storage'), async () => {
      inFlight += 1
      most = Math.max(most, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 1))
      inFlight -= 1
      return 1
    })
    expect(total).toBe(40)
    expect(most).toBe(1)
  })
})
