/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CLIENT_FEATURE_CEILINGS,
  clientFeatureFindings,
  measureClientFeatures,
  readClientFeatures,
  staticClosure,
  type ClientFeatureCeiling,
} from './client-feature-ceilings'
import type { RuntimeModule } from './js-chunks'

const mod = (path: string, source: string, size = source.length): RuntimeModule => ({
  path,
  name: path.split('/').at(-1) ?? path,
  size,
  source,
})

const helper = mod('c/helper-1.js', 'export{t};', 900)
const loader = mod(
  'client-bundle.js',
  'import{t}from"./c/helper-1.js";const f={core:()=>import("./c/core-1.js"),nav:()=>import("./c/nav-1.js")};',
  1200
)
const core = mod('c/core-1.js', 'import{t}from"./helper-1.js";', 30_000)
const shared = mod('c/shared-1.js', 'export{x};', 300)
const engine = mod('c/engine-1.js', 'var LAZY_ENGINE_MARK=1;', 7000)

const row: ClientFeatureCeiling = {
  feature: 'nav',
  chunkPrefix: 'nav-',
  ceilingBytes: 2048,
  lazyModules: [{ module: 'engine.ts', marker: 'LAZY_ENGINE_MARK' }],
}

const measure = (nav: RuntimeModule, extra: readonly RuntimeModule[] = []) =>
  measureClientFeatures(loader, [helper, core, shared, engine, nav, ...extra], 'core-', [row])

describe('staticClosure', () => {
  test('follows static imports only, resolving relative specifiers', () => {
    const closure = staticClosure([loader, helper, core], [loader.path])
    expect([...closure].toSorted()).toEqual(['c/helper-1.js', 'client-bundle.js'])
  })
})

describe('measureClientFeatures', () => {
  test('weighs the entry and its static imports, minus what the loader already brings', () => {
    const nav = mod(
      'c/nav-1.js',
      'import{t}from"./helper-1.js";import{x}from"./shared-1.js";import("./engine-1.js")',
      1500
    )
    const [result] = measure(nav)
    expect(result?.bytes).toBe(1500 + 300)
    expect(clientFeatureFindings(measure(nav))).toEqual([])
  })

  test('fails when the feature outgrows its ceiling', () => {
    const nav = mod('c/nav-1.js', 'import("./engine-1.js")', 2049)
    const findings = clientFeatureFindings(measure(nav))
    expect(findings).toHaveLength(1)
    expect(findings[0]).toContain('OVER ITS CEILING by 1 B')
  })

  test('fails when a lazy module is reached statically from the feature entry', () => {
    const nav = mod('c/nav-1.js', 'import{n}from"./engine-1.js";', 1000)
    const findings = clientFeatureFindings(measure(nav))
    expect(findings.some((f) => f.includes('LOADS ITS LAZY RUNTIME UP FRONT'))).toBe(true)
    expect(findings.some((f) => f.includes('OVER ITS CEILING'))).toBe(true)
  })

  test('fails when a lazy module is folded into core', () => {
    const nav = mod('c/nav-1.js', 'import("./engine-1.js")', 1000)
    const fat = mod('c/core-1.js', 'var LAZY_ENGINE_MARK=1;', 30_000)
    const findings = clientFeatureFindings(
      measureClientFeatures(loader, [helper, fat, shared, engine, nav], 'core-', [row])
    )
    expect(findings).toHaveLength(1)
    expect(findings[0]).toContain('engine.ts [LAZY_ENGINE_MARK]')
  })

  test('throws on a dead marker, a missing or duplicated entry, and an entry the loader imports', () => {
    const nav = mod('c/nav-1.js', 'import("./engine-1.js")', 1000)
    const dead = { ...row, lazyModules: [{ module: 'gone.ts', marker: 'NOWHERE_AT_ALL' }] }
    expect(() =>
      measureClientFeatures(loader, [helper, core, engine, nav], 'core-', [dead])
    ).toThrow('match nothing')
    expect(() => measureClientFeatures(loader, [helper, core, engine], 'core-', [row])).toThrow(
      'found 0'
    )
    expect(() =>
      measureClientFeatures(loader, [helper, core, engine, nav, mod('c/nav-2.js', '')], 'core-', [
        row,
      ])
    ).toThrow('found 2')
    const greedy = mod('client-bundle.js', 'import"./c/nav-1.js";import("./c/core-1.js")', 100)
    expect(() =>
      measureClientFeatures(greedy, [helper, core, engine, nav], 'core-', [row])
    ).toThrow('statically imported by the loader')
  })
})

describe('readClientFeatures', () => {
  test('refuses a partition with no loader', () => {
    expect(() => readClientFeatures({ eager: [], lazy: [] }, 'core-')).toThrow('no loader')
  })
})

describe('CLIENT_FEATURE_CEILINGS', () => {
  test('every row names the lazy modules it holds back', () => {
    for (const ceiling of CLIENT_FEATURE_CEILINGS) {
      expect(ceiling.ceilingBytes).toBeGreaterThan(0)
      expect(ceiling.lazyModules.length).toBeGreaterThan(0)
    }
  })
})
