/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the chunk reader and the duplication ratio.
 *
 * `sumJsBytes` and `measureDuplication` ARE the Performance Budget check — every
 * budget it enforces is computed from their output — so the two ways they can be
 * wrong are the two ways the gate can be wrong:
 *
 *   - Over-measuring fails a healthy build, which gets the check skipped.
 *   - Under-measuring passes the exact regression the check exists to catch, and
 *     does it silently. A `sumJsBytes` that stopped reading returns 0 and is
 *     green forever.
 *
 * Both directions are pinned below, notably the boundary between a re-export
 * façade (ratio ~1.0, must PASS) and a genuine second copy (ratio ~2.0, must
 * FAIL), which is the distinction the whole duplication rule rests on.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  measureDuplication,
  parseChunkImports,
  partitionClientRuntime,
  readClientRuntime,
  readJsChunks,
  runPartitionCanary,
  sumJsBytes,
  type Chunk,
  type RuntimeModule,
} from './js-chunks'

let dir: string

const write = (name: string, body: string): void => {
  writeFileSync(join(dir, name), body)
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sovrium-js-chunks-test-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** Build an in-memory chunk without touching disk. */
const chunk = (name: string, size: number, source: string): Chunk => ({ name, size, source })

describe('sumJsBytes', () => {
  test('sums only .js files and ignores other extensions', () => {
    write('a.js', 'x'.repeat(100))
    write('b.js', 'y'.repeat(250))
    write('c.txt', 'z'.repeat(9999))
    write('d.css', 'w'.repeat(4444))
    expect(sumJsBytes(dir)).toBe(350)
  })

  test('returns 0 for a missing directory rather than throwing', () => {
    // The production sentinels — not a stack trace — must report a collapsed
    // walk, so this path has to be quiet and wrong-in-the-loud-direction.
    expect(sumJsBytes(join(dir, 'does-not-exist'))).toBe(0)
  })
})

describe('readJsChunks', () => {
  test('reports name, size and source for each .js file', () => {
    const found = readJsChunks(dir).toSorted((a, b) => a.name.localeCompare(b.name))
    expect(found.map((c) => c.name)).toEqual(['a.js', 'b.js'])
    expect(found[0]?.size).toBe(100)
    expect(found[0]?.source).toBe('x'.repeat(100))
  })
})

describe('measureDuplication', () => {
  const LIB = [{ name: 'Heavy', markers: ['HEAVY_MARKER'] }]

  test('a library confined to one chunk scores ratio 1', () => {
    const measures = measureDuplication(
      [chunk('big.js', 400_000, 'HEAVY_MARKER body'), chunk('other.js', 50_000, 'unrelated')],
      LIB
    )
    expect(measures[0]?.ratio).toBe(1)
    expect(measures[0]?.chunks.map((c) => c.name)).toEqual(['big.js'])
  })

  test('a genuine second copy scores ratio 2 and would fail the 1.5 ceiling', () => {
    // The regression the check exists to catch: the dedupe hoisting breaks and
    // the same library body lands in two chunks.
    const measures = measureDuplication(
      [chunk('a.js', 400_000, 'HEAVY_MARKER body'), chunk('b.js', 400_000, 'HEAVY_MARKER body')],
      LIB
    )
    expect(measures[0]?.ratio).toBe(2)
    expect(measures[0]?.ratio).toBeGreaterThan(1.5)
  })

  test('a small re-export façade beside the real body stays under the ceiling', () => {
    // Measured shape, not invented: React DOM's real 517 KB chunk sits beside a
    // 3.7 KB façade that merely names its exports. A chunk-COUNT rule fails this
    // healthy build; the ratio rule must not.
    const measures = measureDuplication(
      [chunk('body.js', 517_000, 'HEAVY_MARKER body'), chunk('facade.js', 3700, 'HEAVY_MARKER')],
      LIB
    )
    expect(measures[0]?.ratio).toBeLessThan(1.5)
    expect(measures[0]?.chunks).toHaveLength(2)
  })

  test('a library matched by no chunk scores 0 so the liveness assert can see it', () => {
    const measures = measureDuplication([chunk('a.js', 100, 'nothing here')], LIB)
    expect(measures[0]?.ratio).toBe(0)
    expect(measures[0]?.chunks).toHaveLength(0)
  })

  test('any one marker matching is enough', () => {
    const measures = measureDuplication(
      [chunk('a.js', 100, 'SECOND')],
      [{ name: 'Heavy', markers: ['FIRST', 'SECOND'] }]
    )
    expect(measures[0]?.chunks).toHaveLength(1)
  })
})

describe('parseChunkImports', () => {
  test('splits static from dynamic specifiers in minified ESM', () => {
    const imports = parseChunkImports(
      'import{t,e}from"./a.js";import"./b.js";export*from"./c.js";export{x as y}from"./d.js";' +
        'const l=()=>import("./e.js");'
    )
    expect(imports.static).toEqual(['./a.js', './b.js', './c.js', './d.js'])
    expect(imports.dynamic).toEqual(['./e.js'])
  })

  test('a quoted path that no import names is not an import (the preload map)', () => {
    const imports = parseChunkImports(
      'n(import.meta.url,[["./client-chunks/x.js",2]]);var s="./y.js"'
    )
    expect(imports).toEqual({ static: [], dynamic: [] })
  })
})

const mod = (path: string, source: string): RuntimeModule => ({
  path,
  name: path.split('/').pop() ?? path,
  size: Buffer.byteLength(source),
  source,
})

const paths = (set: readonly RuntimeModule[]): readonly string[] =>
  set.map((m) => m.path).toSorted()

describe('partitionClientRuntime', () => {
  const PREFIX = 'client-core-runtime-'
  const helper = mod('client-chunks/helper.js', 'export const t=1')
  const menu = mod('client-chunks/menu.js', 'export const m=1')
  const menuDep = mod('client-chunks/menu-dep.js', 'export const d=1')
  const menuWithDep = mod('client-chunks/menu.js', 'import{d}from"./menu-dep.js"')
  const core = mod(
    `client-chunks/${PREFIX}a.js`,
    'import{t}from"./helper.js";const o=()=>import("./menu.js")'
  )
  const loader = mod(
    'client-bundle.js',
    `import{t}from"./client-chunks/helper.js";import("./client-chunks/${PREFIX}a.js")`
  )

  test('the loader, core and their static closure are eager; an import() target is lazy', () => {
    const { eager, lazy } = partitionClientRuntime(loader, [helper, menu, core], PREFIX)
    expect(paths(eager)).toEqual(paths([loader, helper, core]))
    expect(paths(lazy)).toEqual([menu.path])
  })

  test('a static import OF a lazy chunk stays lazy', () => {
    const { eager, lazy } = partitionClientRuntime(
      loader,
      [helper, menuWithDep, menuDep, core],
      PREFIX
    )
    expect(paths(eager)).toEqual(paths([loader, helper, core]))
    expect(paths(lazy)).toEqual(paths([menuWithDep, menuDep]))
  })

  test('a static import FROM core is eager even when it is named nowhere else', () => {
    const eagerMenuCore = mod(`client-chunks/${PREFIX}a.js`, 'import"./menu.js"')
    const { eager } = partitionClientRuntime(loader, [helper, menu, eagerMenuCore], PREFIX)
    expect(paths(eager)).toContain(menu.path)
  })

  test('fails closed on a chunk nothing reaches', () => {
    const orphan = mod('client-chunks/orphan.js', 'export const o=1')
    expect(() => partitionClientRuntime(loader, [helper, menu, core, orphan], PREFIX)).toThrow(
      /client-chunks\/orphan\.js is imported by no module/
    )
  })

  test('fails closed on an import that resolves to no module of the build', () => {
    const dangling = mod(`client-chunks/${PREFIX}a.js`, 'import{t}from"./missing.js"')
    expect(() => partitionClientRuntime(loader, [helper, dangling], PREFIX)).toThrow(
      /not a module of the build/
    )
  })

  test('fails closed on a bare specifier', () => {
    const bare = mod(`client-chunks/${PREFIX}a.js`, 'import{t}from"react"')
    expect(() => partitionClientRuntime(loader, [helper, bare], PREFIX)).toThrow(/not relative/)
  })

  test('fails closed on zero or two core chunks', () => {
    expect(() => partitionClientRuntime(loader, [helper, menu], PREFIX)).toThrow(/exactly one/)
    const second = mod(`client-chunks/${PREFIX}b.js`, '')
    expect(() => partitionClientRuntime(loader, [helper, menu, core, second], PREFIX)).toThrow(
      /exactly one/
    )
  })

  test('fails closed when the loader never names the core chunk', () => {
    const blind = mod('client-bundle.js', 'import{t}from"./client-chunks/helper.js"')
    expect(() => partitionClientRuntime(blind, [helper, menu, core], PREFIX)).toThrow(
      /never imports/
    )
  })

  test('readClientRuntime reads the same partition from disk', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-client-runtime-test-'))
    try {
      mkdirSync(join(root, 'client-chunks'))
      for (const m of [loader, helper, menu, core]) writeFileSync(join(root, m.path), m.source)
      const { eager, lazy } = readClientRuntime(root, 'client-chunks', PREFIX)
      expect(paths(eager)).toEqual(paths([loader, helper, core]))
      expect(lazy.map((m) => m.size)).toEqual([menu.size])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('runPartitionCanary passes against the real partition', () => {
    expect(() => runPartitionCanary(PREFIX)).not.toThrow()
  })
})
