/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { CoverageService, CoverageServiceLive, emptyLayers } from './coverage-service'
import { FileSystemService } from './file-system-service'
import type { CoverageResult, LayerConfig } from './coverage-service'

/**
 * A `FileSystemService` backed by an in-memory file list.
 *
 * Only `glob` and `exists` are reachable from `CoverageService`; the rest fail
 * loudly rather than returning a plausible value, so a future dependency on
 * them shows up as a test failure instead of as a silently-different answer.
 */
const stubFs = (files: readonly string[], onExists?: (path: string) => void) =>
  Layer.succeed(
    FileSystemService,
    FileSystemService.of({
      glob: (pattern: string) => {
        // Only the two shapes CoverageService asks for: `<path>/**/*.ts(x)`.
        const root = pattern.slice(0, pattern.indexOf('/**'))
        const extension = pattern.endsWith('.tsx') ? '.tsx' : '.ts'
        return Effect.succeed(
          files.filter(
            (f) =>
              f.startsWith(`${root}/`) &&
              f.endsWith(extension) &&
              !(extension === '.ts' && f.endsWith('.tsx'))
          )
        )
      },
      exists: (path: string) => {
        onExists?.(path)
        return Effect.succeed(files.includes(path))
      },
      readFile: () => Effect.die('CoverageService must not read files'),
      writeFile: () => Effect.die('CoverageService must not write files'),
      mkdir: () => Effect.die('CoverageService must not create directories'),
      format: () => Effect.die('CoverageService must not format'),
      writeFormatted: () => Effect.die('CoverageService must not write files'),
    })
  )

const withCoverage = <A, E>(
  files: readonly string[],
  use: (service: CoverageService) => Effect.Effect<A, E>,
  onExists?: (path: string) => void
) =>
  Effect.runPromise(
    Effect.result(
      Effect.flatMap(CoverageService, use).pipe(
        Effect.provide(CoverageServiceLive.pipe(Layer.provide(stubFs(files, onExists))))
      )
    )
  )

const domain: LayerConfig = { name: 'domain', path: 'src/domain', enabled: true }
const disabled: LayerConfig = { name: 'application', path: 'src/application', enabled: false }

describe('CoverageService.checkLayer', () => {
  test('counts a source file with a co-located sibling as tested', async () => {
    const result = await withCoverage(
      ['src/domain/a.ts', 'src/domain/a.test.ts', 'src/domain/b.ts'],
      (service) => service.checkLayer(domain)
    )

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.sourceFiles).toBe(2)
    expect(result.success.testedFiles).toBe(1)
    expect(result.success.missingTests).toEqual(['src/domain/b.ts'])
  })

  test('a .tsx source expects a .test.tsx sibling, not a .test.ts one', async () => {
    const result = await withCoverage(['src/domain/c.tsx', 'src/domain/c.test.tsx'], (service) =>
      service.checkLayer(domain)
    )

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.missingTests).toEqual([])
  })

  test('excluded shapes are not source files at all', async () => {
    // index barrels, type/constant modules and generated artifacts have no
    // hand-written logic to test; a co-located test would assert values a human
    // never chose.
    const result = await withCoverage(
      [
        'src/domain/index.ts',
        'src/domain/types.ts',
        'src/domain/constants.ts',
        'src/domain/thing.generated.ts',
        'src/domain/real.ts',
        'src/domain/real.test.ts',
      ],
      (service) => service.checkLayer(domain)
    )

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.sourceFiles).toBe(1)
    expect(result.success.missingTests).toEqual([])
  })

  test('a DISABLED layer is reported as clean without being scanned', async () => {
    const probed: string[] = []
    const result = await withCoverage(
      ['src/application/x.ts'],
      (service) => service.checkLayer(disabled),
      (path) => probed.push(path)
    )

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.sourceFiles).toBe(0)
    expect(result.success.coverage).toBe(100)
    expect(probed).toEqual([])
  })

  test('every source file is probed exactly once', async () => {
    // The presence probe is now concurrent (32 at a time) rather than a
    // sequential `for` loop. Concurrency must not change WHAT is asked.
    const probed: string[] = []
    const files = Array.from({ length: 100 }, (_, i) => `src/domain/f${i}.ts`)

    await withCoverage(
      files,
      (service) => service.checkLayer(domain),
      (p) => probed.push(p)
    )

    expect(probed).toHaveLength(100)
    expect(new Set(probed).size).toBe(100)
    expect(probed).toContain('src/domain/f0.test.ts')
  })
})

describe('CoverageService — the vacuity guard', () => {
  test('emptyLayers names an ENABLED layer that discovered nothing', () => {
    const results: readonly CoverageResult[] = [
      { layer: 'domain', sourceFiles: 0, testedFiles: 0, coverage: 100, missingTests: [] },
      { layer: 'application', sourceFiles: 0, testedFiles: 0, coverage: 100, missingTests: [] },
    ]

    // `application` is disabled, so its emptiness is the configuration working.
    expect(emptyLayers(results, [domain, disabled])).toEqual(['domain'])
  })

  test('enforce FAILS on a layer that discovered nothing, rather than reporting clean', async () => {
    // The silent-success hole: "0 missing" reads the same whether the gate
    // scanned 900 files or none. A moved layer path or a broken glob would
    // otherwise turn this gate green while checking nothing.
    const result = await withCoverage([], (service) => service.enforce([domain]))

    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure._tag).toBe('CoverageDiscoveryError')
  })

  test('enforce FAILS on missing tests once discovery is non-empty', async () => {
    const result = await withCoverage(['src/domain/untested.ts'], (service) =>
      service.enforce([domain])
    )

    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure._tag).toBe('CoverageCheckError')
  })

  test('POSITIVE CONTROL: enforce passes when discovery is real and complete', async () => {
    const result = await withCoverage(['src/domain/ok.ts', 'src/domain/ok.test.ts'], (service) =>
      service.enforce([domain])
    )

    expect(result._tag).toBe('Success')
  })
})
