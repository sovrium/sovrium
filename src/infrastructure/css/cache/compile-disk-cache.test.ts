/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  compileCacheEntryPath,
  compileCacheKeyOf,
  decodeCompileCacheEntry,
  encodeCompileCacheEntry,
  fileStatsFingerprint,
  isCompileCacheDisabled,
  readCompileCacheEntry,
  resolveCompileCacheDir,
  withCompileDiskCache,
  writeCompileCacheEntry,
} from './compile-disk-cache'
import type { CompiledCSS } from './css-cache-service'

const KEY = compileCacheKeyOf('1.2.3', ['engine', 'postcss', 'code'], 'design::["p-4"]')

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sovrium-tw-cache-test-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** A compute that counts its runs, so a hit can be told from a miss. */
const countingCompute = (css: string) => {
  const runs = { count: 0 }
  const compute: Effect.Effect<CompiledCSS> = Effect.sync(() => {
    runs.count += 1
    return { css, timestamp: Date.now() }
  })
  return { runs, compute }
}

describe('compileCacheKeyOf', () => {
  test('is stable for the same engine and inputs', () => {
    expect(compileCacheKeyOf('1.2.3', ['a', 'b'], 'x')).toEqual(
      compileCacheKeyOf('1.2.3', ['a', 'b'], 'x')
    )
  })

  test('moves the engine directory when any engine part changes', () => {
    const base = compileCacheKeyOf('1.2.3', ['a', 'postcss'], 'x')
    expect(compileCacheKeyOf('1.2.4', ['a', 'postcss'], 'x').engineDir).not.toBe(base.engineDir)
    expect(compileCacheKeyOf('1.2.3', ['a', 'native-free'], 'x').engineDir).not.toBe(base.engineDir)
    expect(compileCacheKeyOf('1.2.3', ['a', 'postcss'], 'x').inputsDigest).toBe(base.inputsDigest)
  })

  test('moves the inputs digest when the compile inputs change', () => {
    const base = compileCacheKeyOf('1.2.3', ['a'], 'design::["p-4"]')
    const other = compileCacheKeyOf('1.2.3', ['a'], 'design::["p-8"]')
    expect(other.inputsDigest).not.toBe(base.inputsDigest)
    expect(other.engineDir).toBe(base.engineDir)
  })

  test('keeps the version readable and the directory name file-safe', () => {
    const key = compileCacheKeyOf('1.0.0+build/7', ['a'], 'x')
    expect(key.engineDir).toMatch(/^1\.0\.0_build_7-[a-f0-9]{16}$/)
    expect(key.inputsDigest).toMatch(/^[a-f0-9]{64}$/)
  })
})

describe('entry encoding', () => {
  test('round-trips a stylesheet', () => {
    const css = '.a{color:red}\n/* é */'
    expect(decodeCompileCacheEntry(encodeCompileCacheEntry(css))).toBe(css)
  })

  test('rejects a missing header, a truncated body and an edited body', () => {
    const entry = encodeCompileCacheEntry('.a{color:red}')
    expect(decodeCompileCacheEntry('.a{color:red}')).toBeUndefined()
    expect(decodeCompileCacheEntry(entry.slice(0, -2))).toBeUndefined()
    expect(decodeCompileCacheEntry(entry.replace('red', 'blu'))).toBeUndefined()
  })
})

describe('withCompileDiskCache', () => {
  test('a miss compiles and stores; the next call is a hit that does not compile', async () => {
    const first = countingCompute('.a{color:red}')
    const missed = await Effect.runPromise(
      withCompileDiskCache({ dir, key: KEY }, first.compute, () => true)
    )
    expect(missed.reused).toBeUndefined()
    expect(first.runs.count).toBe(1)

    const second = countingCompute('.never{}')
    const hit = await Effect.runPromise(
      withCompileDiskCache({ dir, key: KEY }, second.compute, () => true)
    )
    expect(hit).toMatchObject({ css: '.a{color:red}', reused: true })
    expect(second.runs.count).toBe(0)
  })

  test('a corrupt entry is recompiled and overwritten', async () => {
    const path = compileCacheEntryPath(dir, KEY)
    mkdirSync(join(dir, KEY.engineDir), { recursive: true })
    writeFileSync(path, encodeCompileCacheEntry('.old{}').replace('.old', '.bad'))

    const { runs, compute } = countingCompute('.fresh{}')
    const result = await Effect.runPromise(
      withCompileDiskCache({ dir, key: KEY }, compute, () => true)
    )
    expect(result.css).toBe('.fresh{}')
    expect(runs.count).toBe(1)
    expect(decodeCompileCacheEntry(await readFile(path, 'utf8'))).toBe('.fresh{}')
  })

  test('a result the caller marks uncacheable is served but not stored', async () => {
    const { compute } = countingCompute('.fallback{}')
    await Effect.runPromise(withCompileDiskCache({ dir, key: KEY }, compute, () => false))
    expect(await Effect.runPromise(readCompileCacheEntry(compileCacheEntryPath(dir, KEY)))).toBe(
      undefined
    )
  })

  test('no target (cache off) only compiles and writes nothing', async () => {
    const { runs, compute } = countingCompute('.a{}')
    await Effect.runPromise(withCompileDiskCache(undefined, compute, () => true))
    await Effect.runPromise(withCompileDiskCache(undefined, compute, () => true))
    expect(runs.count).toBe(2)
    expect(readdirSync(dir)).toEqual([])
  })

  test('an unwritable cache directory does not fail the compile', async () => {
    const blocked = join(dir, 'not-a-dir')
    writeFileSync(blocked, 'file in the way')
    const { compute } = countingCompute('.a{}')
    const result = await Effect.runPromise(
      withCompileDiskCache({ dir: blocked, key: KEY }, compute, () => true)
    )
    expect(result.css).toBe('.a{}')
  })
})

describe('writeCompileCacheEntry', () => {
  test('writes atomically: the final entry exists and no temporary file is left', async () => {
    await Effect.runPromise(writeCompileCacheEntry(dir, KEY, '.a{}'))
    expect(readdirSync(join(dir, KEY.engineDir))).toEqual([`${KEY.inputsDigest}.css`])
  })

  test('replaces an existing entry whole', async () => {
    await Effect.runPromise(writeCompileCacheEntry(dir, KEY, '.a{}'))
    await Effect.runPromise(writeCompileCacheEntry(dir, KEY, '.b{}'))
    expect(await Effect.runPromise(readCompileCacheEntry(compileCacheEntryPath(dir, KEY)))).toBe(
      '.b{}'
    )
  })

  test('prunes engine directories untouched for 30 days, keeps recent ones', async () => {
    const now = Date.now()
    const old = join(dir, '0.0.1-aaaaaaaaaaaaaaaa')
    const recent = join(dir, '0.0.2-bbbbbbbbbbbbbbbb')
    mkdirSync(old)
    mkdirSync(recent)
    const fortyDaysAgo = (now - 40 * 24 * 60 * 60 * 1000) / 1000
    utimesSync(old, fortyDaysAgo, fortyDaysAgo)

    await Effect.runPromise(writeCompileCacheEntry(dir, KEY, '.a{}', now))
    expect(readdirSync(dir).toSorted()).toEqual(
      [KEY.engineDir, '0.0.2-bbbbbbbbbbbbbbbb'].toSorted()
    )
  })
})

describe('readCompileCacheEntry', () => {
  test('a missing file is a plain miss', async () => {
    expect(await Effect.runPromise(readCompileCacheEntry(join(dir, 'nope.css')))).toBeUndefined()
  })
})

describe('isCompileCacheDisabled', () => {
  test('only an explicit off disables the cache', () => {
    expect(isCompileCacheDisabled({})).toBe(false)
    expect(isCompileCacheDisabled({ SOVRIUM_TAILWIND_CACHE: 'on' })).toBe(false)
    expect(isCompileCacheDisabled({ SOVRIUM_TAILWIND_CACHE: 'off' })).toBe(true)
    expect(isCompileCacheDisabled({ SOVRIUM_TAILWIND_CACHE: ' OFF ' })).toBe(true)
  })
})

describe('resolveCompileCacheDir', () => {
  test('the explicit directory wins over every default', () => {
    expect(
      resolveCompileCacheDir(
        { SOVRIUM_TAILWIND_CACHE_DIR: '/scratch/tw', XDG_CACHE_HOME: '/xdg' },
        'linux',
        '/home/u'
      )
    ).toBe('/scratch/tw')
  })

  test('XDG_CACHE_HOME, then LOCALAPPDATA on Windows, then ~/.cache', () => {
    expect(resolveCompileCacheDir({ XDG_CACHE_HOME: '/xdg' }, 'linux', '/home/u')).toBe(
      join('/xdg', 'sovrium', 'tailwind')
    )
    expect(resolveCompileCacheDir({ LOCALAPPDATA: 'C:\\Local' }, 'win32', 'C:\\Users\\u')).toBe(
      join('C:\\Local', 'sovrium', 'cache', 'tailwind')
    )
    expect(resolveCompileCacheDir({ LOCALAPPDATA: 'C:\\Local' }, 'darwin', '/Users/u')).toBe(
      join('/Users/u', '.cache', 'sovrium', 'tailwind')
    )
    expect(resolveCompileCacheDir({ XDG_CACHE_HOME: '  ' }, 'linux', '/home/u')).toBe(
      join('/home/u', '.cache', 'sovrium', 'tailwind')
    )
  })
})

describe('fileStatsFingerprint', () => {
  test('changes when a file changes and marks a missing one', () => {
    const file = join(dir, 'a.ts')
    writeFileSync(file, 'one')
    const before = fileStatsFingerprint([file, join(dir, 'gone.ts')])
    expect(before).toContain(':missing')
    writeFileSync(file, 'one-two')
    expect(fileStatsFingerprint([file, join(dir, 'gone.ts')])).not.toBe(before)
  })
})
