/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the runtime asset builder's pure pieces: `minifyClientScript`,
 * the node_modules refusal, and the two guards on the split client runtime
 * build (`padEmptyChunks`, `assertSingleCoreRuntimeChunk`).
 *
 * On `minifyClientScript`:
 *
 * The static client scripts are the one payload EVERY visitor of EVERY
 * self-hosted instance downloads, and since this function replaced a
 * `copyFileSync` they are no longer the bytes a developer can read in `src/`.
 * That buys ~20 KB and costs a guarantee: the shipped file is now a
 * TRANSFORMATION of the source, and the two ways a transformation can be wrong
 * are both silent.
 *
 *   - It can drop a load-bearing string literal. These scripts are plain IIFEs
 *     whose entire contract with the page is its selectors, storage keys and
 *     cookie name; a minifier renames identifiers freely and must never touch
 *     those. A script shipped without them is a no-op that 200s.
 *   - It can drop the `'use strict'` directive the sources open with. Bun's
 *     minifier DOES — which is why the production function re-adds it — and the
 *     demotion to sloppy mode is invisible until an undeclared assignment
 *     silently creates a global instead of throwing.
 *
 * The sentinel guard exists for the first. A test that only asserted the guard
 * passes on healthy input would be decoration, so the case that matters here is
 * the one proving it FIRES: `throws on a dropped sentinel` is the canary, in the
 * shape `scripts/drift/` uses throughout.
 *
 * The real `language-switcher.js` is used rather than a fixture for the happy
 * path, because a fixture cannot go stale against the file that actually ships.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  assertSingleCoreRuntimeChunk,
  describeNonCanonicalNodeModules,
  distDirFromArgv,
  findOrphanedPackages,
  minifyClientScript,
  nonCanonicalNodeModulesRefusal,
  padEmptyChunks,
} from './runtime-assets'
import { THROWAWAY_RUNTIME_MANIFEST_ENV } from './throwaway-runtime-manifest'

// `d3-scale/d3-array` → `node_modules/d3-scale/node_modules/d3-array`; a scoped
// name is two segments (`@s/a/@s/b` → `@s/a/node_modules/@s/b`).
const installPath = (key: string): string => {
  const segments = key.split('/')
  const names = segments.reduce<readonly string[]>((acc, segment, i) => {
    if (segment.startsWith('@')) return acc
    const previous = segments[i - 1]
    return [...acc, previous?.startsWith('@') === true ? `${previous}/${segment}` : segment]
  }, [])
  return join('node_modules', names.join('/node_modules/'))
}

describe('describeNonCanonicalNodeModules', () => {
  const roots: string[] = []
  const freshRoot = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-node-modules-'))
    roots.push(root)
    return root
  }
  afterAll(() => {
    roots.forEach((root) => rmSync(root, { recursive: true, force: true }))
  })

  test('accepts a real node_modules directory', () => {
    const root = freshRoot()
    mkdirSync(join(root, 'node_modules'))
    expect(describeNonCanonicalNodeModules(root)).toBeNull()
  })

  // The canary: the shape that put three different chunk names for one
  // unchanged island into the committed manifest.
  test('refuses a symlinked node_modules and names its target', () => {
    const root = freshRoot()
    const target = join(root, 'elsewhere')
    mkdirSync(target)
    symlinkSync(target, join(root, 'node_modules'))
    expect(describeNonCanonicalNodeModules(root)).toMatch(/is a symlink to .*elsewhere/)
  })

  test('refuses a missing node_modules, which borrows an enclosing checkout', () => {
    expect(describeNonCanonicalNodeModules(freshRoot())).toMatch(/does not exist/)
  })

  const lockedRoot = (lockKeys: readonly string[], installed: readonly string[]): string => {
    const root = freshRoot()
    const packages = Object.fromEntries(lockKeys.map((key) => [key, [`${key}@1.0.0`, '', {}]]))
    // Trailing comma on purpose: bun.lock is JSONC, and a strict JSON.parse would fail open.
    writeFileSync(
      join(root, 'bun.lock'),
      `{ "lockfileVersion": 1, "packages": ${JSON.stringify(packages)}, }`
    )
    installed.forEach((key) => {
      const dir = join(root, installPath(key))
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'package.json'), '{}')
    })
    return root
  }

  // The canary for release 0.38.0's red drift gate: a stale nested copy the
  // lockfile no longer lists, left behind because `bun install` never prunes it.
  test('refuses a node_modules holding a package bun.lock does not list', () => {
    const root = lockedRoot(['d3-array', 'd3-scale'], ['d3-array', 'd3-scale', 'd3-scale/d3-array'])
    expect(describeNonCanonicalNodeModules(root)).toMatch(
      /1 package\(s\) that bun\.lock does not list \(d3-scale\/d3-array\)/
    )
  })

  describe('findOrphanedPackages', () => {
    test('returns nothing when every installed package is in the lockfile', () => {
      const keys = ['@s/a', '@s/a/@s/b', 'c', 'c/d']
      const root = lockedRoot(keys, keys)
      mkdirSync(join(root, 'node_modules', '.bin'))
      mkdirSync(join(root, 'node_modules', 'not-a-package'))
      expect(findOrphanedPackages(root)).toEqual([])
    })

    test('names nested and scoped orphans in lockfile key syntax', () => {
      const root = lockedRoot(['@s/a', 'c'], ['@s/a', '@s/a/@s/b', 'c', 'c/d'])
      expect([...findOrphanedPackages(root)].sort()).toEqual(['@s/a/@s/b', 'c/d'])
    })

    test('fails open without a bun.lock', () => {
      const root = freshRoot()
      mkdirSync(join(root, 'node_modules', 'stray'), { recursive: true })
      writeFileSync(join(root, 'node_modules', 'stray', 'package.json'), '{}')
      expect(findOrphanedPackages(root)).toEqual([])
    })
  })
})

describe('nonCanonicalNodeModulesRefusal (the throwaway opt-out)', () => {
  const roots: string[] = []
  const symlinkedRoot = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-throwaway-'))
    roots.push(root)
    const target = join(root, 'elsewhere')
    mkdirSync(target)
    symlinkSync(target, join(root, 'node_modules'))
    return root
  }
  afterAll(() => {
    roots.forEach((root) => rmSync(root, { recursive: true, force: true }))
  })

  // The canary, again, through the function the generator actually calls:
  // without the opt-out a symlinked install is still refused.
  test('still refuses a symlinked node_modules when no opt-out is declared', () => {
    expect(nonCanonicalNodeModulesRefusal(symlinkedRoot(), {})).toMatch(/is a symlink to/)
  })

  test('proceeds when the opt-out names this exact checkout', () => {
    const root = symlinkedRoot()
    expect(
      nonCanonicalNodeModulesRefusal(root, { [THROWAWAY_RUNTIME_MANIFEST_ENV]: root })
    ).toBeNull()
  })

  test('refuses when the opt-out names a DIFFERENT checkout', () => {
    const root = symlinkedRoot()
    const other = symlinkedRoot()
    expect(
      nonCanonicalNodeModulesRefusal(root, { [THROWAWAY_RUNTIME_MANIFEST_ENV]: other })
    ).toMatch(/is a symlink to/)
  })

  test('refuses a boolean-shaped opt-out', () => {
    expect(
      nonCanonicalNodeModulesRefusal(symlinkedRoot(), { [THROWAWAY_RUNTIME_MANIFEST_ENV]: '1' })
    ).toMatch(/is a symlink to/)
  })

  test('never refuses a real install, opt-out or not', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-throwaway-'))
    roots.push(root)
    mkdirSync(join(root, 'node_modules'))
    expect(nonCanonicalNodeModulesRefusal(root, {})).toBeNull()
  })
})

const CLIENT_SCRIPT_DIR = join(
  import.meta.dir,
  '..',
  '..',
  'src',
  'presentation',
  'render',
  'scripts',
  'client'
)

let dir: string

const writeFixture = (name: string, body: string): string => {
  const path = join(dir, name)
  writeFileSync(path, body)
  return path
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sovrium-minify-test-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('minifyClientScript', () => {
  test('When minifying the real language-switcher Then its load-bearing literals survive', async () => {
    const output = await minifyClientScript(join(CLIENT_SCRIPT_DIR, 'language-switcher.js'), [
      'data-language-switcher-config',
      'sovrium_language',
    ])

    // The querySelector attribute and the localStorage key / cookie name pair.
    // Identifiers around them may be renamed; these may not.
    expect(output).toContain('data-language-switcher-config')
    expect(output).toContain('sovrium_language')
  })

  test('When minifying Then the strict-mode directive Bun drops is restored', async () => {
    const path = writeFixture(
      'strict.js',
      `;(function () {\n  'use strict'\n  window.x = 1\n})()\n`
    )

    const output = await minifyClientScript(path, [])

    // Asserted at position 0, not merely present: a directive prologue only
    // takes effect at the top of the script.
    expect(output.startsWith("'use strict';\n")).toBe(true)
  })

  test('When minifying Then comments are stripped and the result is materially smaller', async () => {
    const path = writeFixture(
      'commented.js',
      `;(function () {\n` +
        `  'use strict'\n` +
        `  // ${'a rationale comment that ships to every visitor. '.repeat(40)}\n` +
        `  document.querySelector('[data-marker]')\n` +
        `})()\n`
    )
    const sourceBytes = Buffer.byteLength(await Bun.file(path).text(), 'utf8')

    const output = await minifyClientScript(path, ['data-marker'])
    const outputBytes = Buffer.byteLength(output, 'utf8')

    expect(output).not.toContain('a rationale comment')
    // The comment is ~1.8 KB of a ~1.9 KB file, so anything near the source size
    // means the minifier stopped minifying.
    expect(outputBytes).toBeLessThan(sourceBytes / 4)
  })

  test('When a sentinel is absent from the output Then it throws naming the literal', async () => {
    const path = writeFixture('no-sentinel.js', `;(function () {\n  const n = 1\n})()\n`)

    // THE CANARY. If this stops throwing, every other assertion here is
    // satisfied by a guard that no longer guards anything.
    await expect(minifyClientScript(path, ['data-never-present'])).rejects.toThrow(
      /data-never-present/
    )
  })

  test('When the source does not parse Then it throws rather than emitting a partial script', async () => {
    const path = writeFixture('broken.js', `;(function () {\n  const = = =\n})()\n`)

    await expect(minifyClientScript(path, [])).rejects.toThrow(/broken\.js/)
  })
})

describe('assertSingleCoreRuntimeChunk', () => {
  test('accepts exactly one core chunk beside other chunks', () => {
    expect(() =>
      assertSingleCoreRuntimeChunk(['client-core-runtime-a1b2c3d4.js', 'shared-x9y8z7w6.js'])
    ).not.toThrow()
  })

  // The canary: a renamed or inlined `core` split point. The server finds the
  // chunk by this basename, so a build without it must not succeed.
  test('refuses a build with no core chunk', () => {
    expect(() => assertSingleCoreRuntimeChunk(['shared-x9y8z7w6.js'])).toThrow(
      /emitted 0 .*client-core-runtime-/
    )
  })

  test('refuses two core chunks and names both', () => {
    expect(() =>
      assertSingleCoreRuntimeChunk([
        'client-core-runtime-a1b2c3d4.js',
        'client-core-runtime-e5f6a7b8.js',
      ])
    ).toThrow(/emitted 2 .*a1b2c3d4.*e5f6a7b8/)
  })

  test('ignores a non-.js file carrying the prefix', () => {
    expect(() =>
      assertSingleCoreRuntimeChunk(['client-core-runtime-a1b2c3d4.js', 'client-core-runtime.map'])
    ).not.toThrow()
  })
})

describe('padEmptyChunks', () => {
  const dirs: string[] = []
  afterAll(() => {
    dirs.forEach((d) => rmSync(d, { recursive: true, force: true }))
  })

  test('pads a zero-byte chunk and leaves a non-empty one untouched', () => {
    const chunkDir = mkdtempSync(join(tmpdir(), 'sovrium-pad-chunks-'))
    dirs.push(chunkDir)
    writeFileSync(join(chunkDir, 'empty-aaaa.js'), '')
    writeFileSync(join(chunkDir, 'full-bbbb.js'), 'export const x=1;')

    padEmptyChunks(chunkDir, 'Test build')

    expect(readFileSync(join(chunkDir, 'empty-aaaa.js'), 'utf8').length).toBeGreaterThan(0)
    expect(readFileSync(join(chunkDir, 'full-bbbb.js'), 'utf8')).toBe('export const x=1;')
  })
})

describe('distDirFromArgv', () => {
  test('falls back to the default when the flag is absent', () => {
    expect(distDirFromArgv(['bun', 'gen.ts'], '/repo/dist')).toBe('/repo/dist')
  })

  test('reads the directory the flag names', () => {
    expect(distDirFromArgv(['bun', 'gen.ts', '--dist-dir', '/tmp/x'], '/repo/dist')).toBe('/tmp/x')
  })

  test('refuses a flag with no value rather than reading the default', () => {
    expect(() => distDirFromArgv(['bun', 'gen.ts', '--dist-dir'], '/repo/dist')).toThrow(
      '--dist-dir needs a directory path'
    )
    expect(() => distDirFromArgv(['bun', 'gen.ts', '--dist-dir', '--other'], '/repo/dist')).toThrow(
      '--dist-dir needs a directory path'
    )
  })
})
