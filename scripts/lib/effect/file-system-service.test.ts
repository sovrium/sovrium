/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, describe, afterAll } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { TestClock } from 'effect/testing'
import { FileSystemService, FileSystemServiceLive } from './file-system-service'

const WORKDIR = mkdtempSync(join(tmpdir(), 'sovrium-fs-service-'))

afterAll(() => {
  rmSync(WORKDIR, { recursive: true, force: true })
})

const run = <A, E>(use: (fs: FileSystemService) => Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.result(
      Effect.flatMap(FileSystemService, use).pipe(Effect.provide(FileSystemServiceLive))
    )
  )

describe('FileSystemService.readFile', () => {
  test('reads a file as UTF-8', async () => {
    const path = join(WORKDIR, 'read.txt')
    writeFileSync(path, 'héllo', 'utf8')

    const result = await run((fs) => fs.readFile(path))

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success).toBe('héllo')
  })

  test('a missing file is FileNotFoundError, distinguishable from a read error', async () => {
    const result = await run((fs) => fs.readFile(join(WORKDIR, 'nope.txt')))

    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure._tag).toBe('FileNotFoundError')
  })
})

describe('FileSystemService.exists', () => {
  // `exists` is `Effect.promise` over a thunk that really is total.
  test('true for a file that exists, false for one that does not — and never fails', async () => {
    const path = join(WORKDIR, 'present.txt')
    writeFileSync(path, 'x', 'utf8')

    const present = await run((fs) => fs.exists(path))
    const absent = await run((fs) => fs.exists(join(WORKDIR, 'absent.txt')))

    expect(present._tag).toBe('Success')
    expect(absent._tag).toBe('Success')
    expect(present._tag === 'Success' ? present.success : undefined).toBe(true)
    expect(absent._tag === 'Success' ? absent.success : undefined).toBe(false)
  })
})

describe('FileSystemService.writeFile', () => {
  test('creates missing parent directories, then writes', async () => {
    const path = join(WORKDIR, 'deep', 'deeper', 'out.txt')

    const result = await run((fs) => fs.writeFile(path, 'content'))

    expect(result._tag).toBe('Success')
    expect(existsSync(path)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('content')
  })

  test('an uncreatable directory fails as DirectoryCreateError WITHOUT being retried', async () => {
    // The retry sits on the WRITE alone. Its policy is exponential-from-100ms
    // with `times: 2`; around the whole generator it would retry a failed mkdir
    // before reporting a failure the first attempt already established.
    //
    // Proved without a stopwatch: under a TestClock nothing advances time, so
    // a retry's backoff sleep never ends and a retried run never settles (the
    // test then fails on its own timeout). Settling at all is the proof that
    // no retry was scheduled, on a loaded machine as on an idle one.
    const blocker = join(WORKDIR, 'a-file-not-a-dir')
    writeFileSync(blocker, 'x', 'utf8')

    const result = await Effect.runPromise(
      Effect.result(
        Effect.flatMap(FileSystemService, (fs) =>
          fs.writeFile(join(blocker, 'sub', 'out.txt'), 'content')
        ).pipe(
          Effect.provide(
            Layer.mergeAll(FileSystemServiceLive, TestClock.layer({ warningDelay: 0 }))
          )
        )
      )
    )

    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure._tag).toBe('DirectoryCreateError')
  })
})

describe('FileSystemService.glob', () => {
  test('matches files and excludes node_modules', async () => {
    // `Bun.Glob` has no `ignore` option, so the exclusion is a filter over the
    // iterable. A regression here would silently pull dependency trees into
    // every caller's corpus.
    const result = await run((fs) => fs.glob('scripts/lib/effect/*.ts'))

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success).toContain('scripts/lib/effect/file-system-service.ts')
    expect(result.success.some((p) => p.includes('node_modules'))).toBe(false)
  })

  test('a non-existent root yields [] rather than throwing', async () => {
    // Load-bearing: `SpecMappingService.validateGlobRoots` relies on this to
    // make a dead glob root detectable at Layer construction instead of as a
    // silent empty match.
    const result = await run((fs) => fs.glob('no/such/root/**/*.ts'))

    expect(result._tag).toBe('Success')
    expect(result._tag === 'Success' ? result.success : undefined).toEqual([])
  })
})

describe('FileSystemService.format', () => {
  test('formats TypeScript with the project config', async () => {
    const result = await run((fs) => fs.format('const   x=1;'))

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    // `format()` runs `bun fmt` AS a file inside the tree, so the project
    // `.prettierrc.json` applies: `semi: false` drops the semicolon.
    expect(result.success).toBe('const x = 1\n')
  }, 30_000)

  test('unparseable input is a typed FormattingError, not a throw', async () => {
    const result = await run((fs) => fs.format('const ( ==='))

    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure._tag).toBe('FormattingError')
  }, 30_000)
})
