/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  getCachedCSS,
  setCachedCSS,
  getCSSCacheKey,
  clearCSSCache,
  getOrComputeCachedCSS,
  getPrecompiledCSSPath,
  loadPrecompiledCSS,
  readPrecompiledStamp,
  stampPrecompiledCSS,
  writePrecompiledCSS,
  type CompiledCSS,
} from './css-cache-service'
import { designCacheKey } from './design-cache-keys'
import type { Design } from '@/domain/models/app/design'

describe('CSS Cache Service', () => {
  describe('getThemeCacheKey', () => {
    test('generates consistent key for same design', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
        },
      }

      const key1 = designCacheKey(design)
      const key2 = designCacheKey(design)

      expect(key1).toBe(key2)
    })

    test('generates different keys for different themes', () => {
      const theme1: Design = {
        colors: {
          primary: '#3b82f6',
        },
      }

      const theme2: Design = {
        colors: {
          primary: '#8b5cf6',
        },
      }

      const key1 = designCacheKey(theme1)
      const key2 = designCacheKey(theme2)

      expect(key1).not.toBe(key2)
    })

    test('generates empty object key for undefined design', () => {
      const key = designCacheKey(undefined)

      expect(key).toBe('{}')
    })

    test('generates same key for empty design and undefined', () => {
      const emptyTheme: Design = {}
      const key1 = designCacheKey(emptyTheme)
      const key2 = designCacheKey(undefined)

      expect(key1).toBe(key2)
      expect(key1).toBe('{}')
    })

    test('handles complex design with multiple properties', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
          secondary: '#8b5cf6',
        },
        typeScale: {
          families: {
            sans: {
              family: 'Inter',
              fallback: 'system-ui',
            },
          },
        },
        spacing: {
          sm: '0.5rem',
          md: '1rem',
        },
      }

      const key = designCacheKey(design)

      expect(key).toBeDefined()
      expect(typeof key).toBe('string')
      expect(key.length).toBeGreaterThan(0)
      expect(key).toContain('primary')
      expect(key).toContain('Inter')
    })

    test('property order does not affect key (normalized sorting)', () => {
      // With normalization, property order should not matter
      const theme1: Design = {
        colors: { primary: '#3b82f6' },
        typeScale: { families: { sans: { family: 'Inter', fallback: 'system-ui' } } },
      }

      const theme2: Design = {
        typeScale: { families: { sans: { family: 'Inter', fallback: 'system-ui' } } },
        colors: { primary: '#3b82f6' },
      }

      const key1 = designCacheKey(theme1)
      const key2 = designCacheKey(theme2)

      // Keys should be the same due to normalization
      expect(key1).toBe(key2)
    })
  })

  describe('getCSSCacheKey', () => {
    const design: Design = { colors: { primary: '#3b82f6' } }

    test('same design + same candidates → same key', () => {
      const key1 = getCSSCacheKey(design, ['p-4', 'flex'])
      const key2 = getCSSCacheKey(design, ['p-4', 'flex'])

      expect(key1).toBe(key2)
    })

    test('same design + DIFFERENT candidates → different key', () => {
      // No stale CSS under --watch: a className edit that does not touch the
      // design must still produce a new cache key.
      const key1 = getCSSCacheKey(design, ['p-4'])
      const key2 = getCSSCacheKey(design, ['p-8'])

      expect(key1).not.toBe(key2)
    })

    test('candidate order does not affect the key', () => {
      const key1 = getCSSCacheKey(design, ['a', 'b', 'c'])
      const key2 = getCSSCacheKey(design, ['c', 'a', 'b'])

      expect(key1).toBe(key2)
    })

    test('different design + same candidates → different key', () => {
      const otherTheme: Design = { colors: { primary: '#8b5cf6' } }
      const key1 = getCSSCacheKey(design, ['p-4'])
      const key2 = getCSSCacheKey(otherTheme, ['p-4'])

      expect(key1).not.toBe(key2)
    })

    test('no candidates is stable and distinct from having candidates', () => {
      const empty1 = getCSSCacheKey(design)
      const empty2 = getCSSCacheKey(design, [])
      const withCandidate = getCSSCacheKey(design, ['p-4'])

      expect(empty1).toBe(empty2)
      expect(empty1).not.toBe(withCandidate)
    })
  })

  describe('getCachedCSS', () => {
    test('returns undefined for non-existent cache key', async () => {
      const program = Effect.gen(function* () {
        const result = yield* getCachedCSS('non-existent-key')
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result).toBeUndefined()
    })

    test('retrieves cached CSS after setting', async () => {
      const cacheKey = 'test-key-' + Date.now()
      const compiled: CompiledCSS = {
        css: 'body { color: red; }',
        timestamp: Date.now(),
      }

      const program = Effect.gen(function* () {
        yield* setCachedCSS(cacheKey, compiled)
        const result = yield* getCachedCSS(cacheKey)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result).toEqual(compiled)
      expect(result?.css).toBe(compiled.css)
      expect(result?.timestamp).toBe(compiled.timestamp)
    })

    test('returns undefined for cleared cache entry', async () => {
      const cacheKey = 'cleared-key-' + Date.now()

      const program = Effect.gen(function* () {
        // Cache is shared, so we just verify non-existent keys return undefined
        const result = yield* getCachedCSS(cacheKey)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result).toBeUndefined()
    })
  })

  describe('setCachedCSS', () => {
    test('stores CSS in cache', async () => {
      const cacheKey = 'set-test-' + Date.now()
      const compiled: CompiledCSS = {
        css: '.container { padding: 1rem; }',
        timestamp: Date.now(),
      }

      const program = Effect.gen(function* () {
        yield* setCachedCSS(cacheKey, compiled)
        const retrieved = yield* getCachedCSS(cacheKey)
        return retrieved
      })

      const result = await Effect.runPromise(program)

      expect(result).toBeDefined()
      expect(result?.css).toBe(compiled.css)
      expect(result?.timestamp).toBe(compiled.timestamp)
    })

    test('overwrites existing cache entry', async () => {
      const cacheKey = 'overwrite-test-' + Date.now()
      const compiled1: CompiledCSS = {
        css: '.old { color: blue; }',
        timestamp: 1000,
      }
      const compiled2: CompiledCSS = {
        css: '.new { color: green; }',
        timestamp: 2000,
      }

      const program = Effect.gen(function* () {
        yield* setCachedCSS(cacheKey, compiled1)
        yield* setCachedCSS(cacheKey, compiled2)
        const result = yield* getCachedCSS(cacheKey)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result).toEqual(compiled2)
      expect(result?.css).toBe(compiled2.css)
      expect(result?.timestamp).toBe(compiled2.timestamp)
    })

    test('handles multiple cache entries independently', async () => {
      const key1 = 'multi-1-' + Date.now()
      const key2 = 'multi-2-' + Date.now()
      const compiled1: CompiledCSS = {
        css: '.first { color: red; }',
        timestamp: 1000,
      }
      const compiled2: CompiledCSS = {
        css: '.second { color: blue; }',
        timestamp: 2000,
      }

      const program = Effect.gen(function* () {
        yield* setCachedCSS(key1, compiled1)
        yield* setCachedCSS(key2, compiled2)
        const result1 = yield* getCachedCSS(key1)
        const result2 = yield* getCachedCSS(key2)
        return { result1, result2 }
      })

      const { result1, result2 } = await Effect.runPromise(program)

      expect(result1).toEqual(compiled1)
      expect(result2).toEqual(compiled2)
    })

    test('handles empty CSS string', async () => {
      const cacheKey = 'empty-css-' + Date.now()
      const compiled: CompiledCSS = {
        css: '',
        timestamp: Date.now(),
      }

      const program = Effect.gen(function* () {
        yield* setCachedCSS(cacheKey, compiled)
        const result = yield* getCachedCSS(cacheKey)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result).toBeDefined()
      expect(result?.css).toBe('')
      expect(result?.timestamp).toBe(compiled.timestamp)
    })

    test('handles large CSS content', async () => {
      const cacheKey = 'large-css-' + Date.now()
      const largeCSS = '.class { property: value; }'.repeat(10_000)
      const compiled: CompiledCSS = {
        css: largeCSS,
        timestamp: Date.now(),
      }

      const program = Effect.gen(function* () {
        yield* setCachedCSS(cacheKey, compiled)
        const result = yield* getCachedCSS(cacheKey)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result).toBeDefined()
      expect(result?.css).toBe(largeCSS)
      expect(result?.css.length).toBe(largeCSS.length)
    })
  })

  describe('cache integration', () => {
    test('maintains cache across multiple Effect operations', async () => {
      const theme1Key = designCacheKey({ colors: { primary: '#3b82f6' } })
      const theme2Key = designCacheKey({ colors: { primary: '#8b5cf6' } })

      const compiled1: CompiledCSS = {
        css: '.theme1 { color: #3b82f6; }',
        timestamp: 1000,
      }
      const compiled2: CompiledCSS = {
        css: '.theme2 { color: #8b5cf6; }',
        timestamp: 2000,
      }

      const program = Effect.gen(function* () {
        // Set both
        yield* setCachedCSS(theme1Key, compiled1)
        yield* setCachedCSS(theme2Key, compiled2)

        // Retrieve both
        const result1 = yield* getCachedCSS(theme1Key)
        const result2 = yield* getCachedCSS(theme2Key)

        // Verify both are still available
        return { result1, result2 }
      })

      const { result1, result2 } = await Effect.runPromise(program)

      expect(result1).toEqual(compiled1)
      expect(result2).toEqual(compiled2)
    })

    test('cache persists across separate Effect runs', async () => {
      const cacheKey = 'persist-test-' + Date.now()
      const compiled: CompiledCSS = {
        css: '.persist { display: block; }',
        timestamp: Date.now(),
      }

      // First run: set cache
      await Effect.runPromise(setCachedCSS(cacheKey, compiled))

      // Second run: retrieve cache
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const retrieved = yield* getCachedCSS(cacheKey)
          return retrieved
        })
      )

      expect(result).toEqual(compiled)
    })
  })

  describe('normalizeTheme', () => {
    test('an absent design keys the same as one declaring nothing CSS-bearing', () => {
      // That identity is what lets both share the app-agnostic compile.
      expect(designCacheKey(undefined)).toBe(designCacheKey({}))
      expect(designCacheKey(undefined)).toBe(designCacheKey({ voice: { pronoun: 'you' } }))
    })

    test('sorts top-level keys alphabetically', () => {
      const design: Design = {
        typeScale: { families: { sans: { family: 'Inter', fallback: 'system-ui' } } },
        colors: { primary: '#3b82f6' },
      }

      const normalized = designCacheKey(design)
      const keys = Object.keys(JSON.parse(normalized) as Record<string, unknown>)

      expect(keys[0]).toBe('colors')
      expect(keys[1]).toBe('typeScale')
    })

    test('sorts nested keys recursively', () => {
      const design: Design = {
        colors: {
          secondary: '#8b5cf6',
          primary: '#3b82f6',
        },
      }

      // The key is a STRING, and the sort is what makes two configs declaring
      // the same tokens in a different order share one compile.
      expect(designCacheKey(design)).toBe(
        designCacheKey({ colors: { primary: '#3b82f6', secondary: '#8b5cf6' } })
      )
      expect(designCacheKey(design).indexOf('primary')).toBeLessThan(
        designCacheKey(design).indexOf('secondary')
      )
    })

    test('carries a nested key whole', () => {
      const design: Design = {
        typeScale: {
          families: {
            sans: {
              family: 'Inter',
              fallback: 'system-ui',
            },
          },
        },
      }

      expect(designCacheKey(design)).toContain('Inter')
      expect(designCacheKey(design)).toContain('system-ui')
    })
  })

  describe('clearCSSCache', () => {
    test('clears all cached entries', async () => {
      const cacheKey = 'clear-test-' + Date.now()
      const compiled: CompiledCSS = {
        css: '.clear { display: none; }',
        timestamp: Date.now(),
      }

      const program = Effect.gen(function* () {
        // Set cache
        yield* setCachedCSS(cacheKey, compiled)

        // Verify it's there
        const beforeClear = yield* getCachedCSS(cacheKey)
        expect(beforeClear).toBeDefined()

        // Clear cache
        yield* clearCSSCache

        // Verify it's gone
        const afterClear = yield* getCachedCSS(cacheKey)
        return afterClear
      })

      const result = await Effect.runPromise(program)
      expect(result).toBeUndefined()
    })
  })

  describe('getOrComputeCachedCSS', () => {
    test('returns cached value if available', async () => {
      const cacheKey = 'compute-cached-' + Date.now()
      const compiled: CompiledCSS = {
        css: '.cached { color: blue; }',
        timestamp: 1000,
      }

      let computeCallCount = 0
      const compute = Effect.sync(() => {
        computeCallCount++
        return { css: '.computed { color: red; }', timestamp: 2000 }
      })

      const program = Effect.gen(function* () {
        // Pre-populate cache
        yield* setCachedCSS(cacheKey, compiled)

        // Get or compute - should return cached, not compute
        const result = yield* getOrComputeCachedCSS(cacheKey, compute)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result).toEqual(compiled)
      expect(computeCallCount).toBe(0) // compute should not have been called
    })

    test('computes and caches value if not available', async () => {
      const cacheKey = 'compute-new-' + Date.now()
      const computedCSS: CompiledCSS = {
        css: '.computed { color: green; }',
        timestamp: Date.now(),
      }

      let computeCallCount = 0
      const compute = Effect.sync(() => {
        computeCallCount++
        return computedCSS
      })

      const program = Effect.gen(function* () {
        // Get or compute - should compute and cache
        const result = yield* getOrComputeCachedCSS(cacheKey, compute)

        // Verify it's now cached
        const cached = yield* getCachedCSS(cacheKey)

        return { result, cached }
      })

      const { result, cached } = await Effect.runPromise(program)

      expect(result).toEqual(computedCSS)
      expect(cached).toEqual(computedCSS)
      expect(computeCallCount).toBe(1)
    })

    test('only computes once on repeated calls with same key', async () => {
      const cacheKey = 'compute-once-' + Date.now()
      const computedCSS: CompiledCSS = {
        css: '.once { color: purple; }',
        timestamp: Date.now(),
      }

      let computeCallCount = 0
      const compute = Effect.sync(() => {
        computeCallCount++
        return computedCSS
      })

      const program = Effect.gen(function* () {
        // First call - computes
        const result1 = yield* getOrComputeCachedCSS(cacheKey, compute)
        // Second call - uses cache
        const result2 = yield* getOrComputeCachedCSS(cacheKey, compute)
        // Third call - uses cache
        const result3 = yield* getOrComputeCachedCSS(cacheKey, compute)

        return { result1, result2, result3 }
      })

      const { result1, result2, result3 } = await Effect.runPromise(program)

      expect(result1).toEqual(computedCSS)
      expect(result2).toEqual(computedCSS)
      expect(result3).toEqual(computedCSS)
      expect(computeCallCount).toBe(1) // only computed once
    })
  })
})

/**
 * Where `build` writes the pre-compiled stylesheet and `start` reads it. Both
 * verbs resolve the path through this one function, and the file belongs with
 * the database: a deployment that moves `SOVRIUM_DATA_DIR` finds the stylesheet
 * `build` wrote exactly where production reads it, not under the working
 * directory.
 */
describe('getPrecompiledCSSPath', () => {
  const VARS = ['SOVRIUM_CSS_FILE', 'SOVRIUM_DATA_DIR', 'SOVRIUM_PROJECT_DIR'] as const

  const withEnv = (vars: Partial<Record<(typeof VARS)[number], string>>, run: () => void) => {
    const previous = VARS.map((name) => [name, process.env[name]] as const)
    VARS.forEach((name) => {
      const value = vars[name]
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    })
    try {
      run()
    } finally {
      previous.forEach(([name, value]) => {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      })
    }
  }

  test('SOVRIUM_CSS_FILE names the exact path and wins over the data directory', () => {
    withEnv({ SOVRIUM_CSS_FILE: '/srv/css/custom.css', SOVRIUM_DATA_DIR: '/srv/data' }, () => {
      expect(getPrecompiledCSSPath()).toBe('/srv/css/custom.css')
    })
  })

  test('unset, the file is output.css inside the data directory, so SOVRIUM_DATA_DIR moves it', () => {
    withEnv({ SOVRIUM_DATA_DIR: '/srv/data' }, () => {
      expect(getPrecompiledCSSPath()).toBe('/srv/data/output.css')
    })
  })

  test('an empty SOVRIUM_CSS_FILE — a scrubbed variable — falls back to the data directory', () => {
    withEnv({ SOVRIUM_CSS_FILE: '', SOVRIUM_DATA_DIR: '/srv/data' }, () => {
      expect(getPrecompiledCSSPath()).toBe('/srv/data/output.css')
    })
  })

  test('with nothing set it is ./.sovrium/output.css under the project directory', () => {
    withEnv({}, () => {
      expect(getPrecompiledCSSPath()).toBe(resolve('./.sovrium/output.css'))
    })
  })
})

/**
 * The stamp line a pre-compiled file opens with. Writer and reader live in this
 * module so the format is pinned in one place; these cases pin what a server
 * relies on: a stamped file reads back its stamp, anything else reads `undefined`.
 */
describe('pre-compiled stamp line', () => {
  const css = 'body { margin: 0; }\n.flex { display: flex; }'

  test('stamping then reading gives the stamp back', () => {
    expect(readPrecompiledStamp(stampPrecompiledCSS(css, 'abc12345'))).toBe('abc12345')
  })

  test('the stamp is the first line and the stylesheet follows unchanged', () => {
    const stamped = stampPrecompiledCSS(css, 'abc12345')
    expect(stamped.split('\n')[0]).toBe('/*! sovrium-css abc12345 */')
    expect(stamped.slice(stamped.indexOf('\n') + 1)).toBe(css)
  })

  test('stamping an already stamped stylesheet replaces the line, never doubles it', () => {
    // A production `build` reads back the file it wrote last time, so the
    // stylesheet it re-stamps already opens with a stamp.
    const twice = stampPrecompiledCSS(stampPrecompiledCSS(css, 'old00000'), 'new00000')
    expect(twice).toBe(stampPrecompiledCSS(css, 'new00000'))
    expect(twice.split('/*! sovrium-css').length - 1).toBe(1)
  })

  test('a file without a stamp line reads undefined', () => {
    expect(readPrecompiledStamp('/* pre-compiled */ body { margin: 0; }')).toBeUndefined()
    expect(readPrecompiledStamp('')).toBeUndefined()
  })

  test('a stamp anywhere but the first line is just a comment', () => {
    expect(readPrecompiledStamp(`body {}\n/*! sovrium-css abc12345 */`)).toBeUndefined()
  })

  test('writing then loading round-trips the stamp and the whole file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-css-stamp-'))
    const path = join(dir, 'nested', 'output.css')
    const previous = process.env.SOVRIUM_CSS_FILE
    process.env.SOVRIUM_CSS_FILE = path
    try {
      const written = await Effect.runPromise(writePrecompiledCSS(css, 'abc12345'))
      expect(written).toBe(path)
      const loaded = await Effect.runPromise(loadPrecompiledCSS)
      expect(loaded?.stamp).toBe('abc12345')
      expect(loaded?.path).toBe(path)
      // The WHOLE file, stamp line included: a server that accepts it serves
      // it byte for byte.
      expect(loaded?.css).toBe(stampPrecompiledCSS(css, 'abc12345'))
    } finally {
      if (previous === undefined) delete process.env.SOVRIUM_CSS_FILE
      else process.env.SOVRIUM_CSS_FILE = previous
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('a pre-stamp file loads with no stamp, and a missing file loads as undefined', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-css-unstamped-'))
    const path = join(dir, 'output.css')
    const previous = process.env.SOVRIUM_CSS_FILE
    process.env.SOVRIUM_CSS_FILE = path
    try {
      expect(await Effect.runPromise(loadPrecompiledCSS)).toBeUndefined()
      await Bun.write(path, '/* pre-compiled */ body { margin: 0; }')
      const loaded = await Effect.runPromise(loadPrecompiledCSS)
      expect(loaded?.stamp).toBeUndefined()
      expect(loaded?.css).toContain('pre-compiled')
    } finally {
      if (previous === undefined) delete process.env.SOVRIUM_CSS_FILE
      else process.env.SOVRIUM_CSS_FILE = previous
      await rm(dir, { recursive: true, force: true })
    }
  })
})
