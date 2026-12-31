/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { FileSystemService } from './file-system-service'

/**
 * Coverage Check Error
 */
export class CoverageCheckError extends Data.TaggedError('CoverageCheckError')<{
  readonly missingTests: readonly string[]
  readonly layer: string
}> {}

/**
 * An ENABLED layer discovered zero source files.
 *
 * It is a failure rather than a pass for the reason the whole `ts-ast-reader`
 * module header gives: a comparison over an empty set reports SUCCESS.
 * `checkAll` says "0 missing" just as happily when it scanned 0 files as when
 * it scanned 900 and found them all tested, so a moved layer path, a broken
 * glob or a partial checkout would turn this gate green while checking nothing.
 *
 * The guard belongs to the service, so that both callers get it:
 * `check-test-file-presence.ts`, the standalone CI shim, and `bun run quality`,
 * which runs the service in-process.
 */
export class CoverageDiscoveryError extends Data.TaggedError('CoverageDiscoveryError')<{
  readonly layers: readonly string[]
}> {}

/**
 * Coverage check result
 */
export interface CoverageResult {
  readonly layer: string
  readonly sourceFiles: number
  readonly testedFiles: number
  readonly coverage: number
  readonly missingTests: readonly string[]
}

/**
 * Layer configuration for coverage checking
 */
export interface LayerConfig {
  readonly name: string
  readonly path: string
  readonly enabled: boolean
}

/**
 * Coverage Service Interface
 */
export interface CoverageService {
  /**
   * Check coverage for a specific layer
   * @param layer - Layer configuration to check
   * @returns Coverage result for the layer
   */
  readonly checkLayer: (layer: LayerConfig) => Effect.Effect<CoverageResult, never>

  /**
   * Check coverage for all enabled layers
   * @param layers - List of layer configurations
   * @returns Array of coverage results
   */
  readonly checkAll: (
    layers: readonly LayerConfig[]
  ) => Effect.Effect<readonly CoverageResult[], never>

  /**
   * Enforce coverage - fail if any enabled layer has missing tests, or if an
   * enabled layer discovered no source files at all.
   * @param layers - List of layer configurations
   * @returns void if all pass, or fails with CoverageCheckError /
   *   CoverageDiscoveryError
   */
  readonly enforce: (
    layers: readonly LayerConfig[]
  ) => Effect.Effect<void, CoverageCheckError | CoverageDiscoveryError>
}

/**
 * Coverage Service Tag (for dependency injection)
 */
export const CoverageService = Context.Service<CoverageService>('CoverageService')

/**
 * File patterns to exclude from coverage checking
 */
const EXCLUDE_PATTERNS = [
  /\.test\.ts$/, // Test files themselves
  /\.test\.tsx$/, // Test files (React)
  /\.d\.ts$/, // Type declaration files
  /index\.ts$/, // Index/barrel files (re-exports only)
  /\.spec\.ts$/, // E2E spec files
  /types\.ts$/, // Pure type files
  /constants\.ts$/, // Constants (no logic to test)
  // Generated artifacts. Same rationale as `constants.ts`: no hand-written
  // logic to test. Their contract is their GENERATOR's — held by the generator's
  // own unit tests, by `Generated Assets Drift` (which regenerates and compares
  // bytes, so a stale or hand-edited file fails), and, for the design-system
  // outputs, by `Design Token Drift` comparing each derivation to its source.
  // A co-located test here would assert values a human never chose.
  /\.generated\.ts$/,
]

/**
 * Default layer configurations
 */
export const DEFAULT_LAYERS: readonly LayerConfig[] = [
  { name: 'domain', path: 'src/domain', enabled: true },
  { name: 'application', path: 'src/application', enabled: false },
  { name: 'infrastructure', path: 'src/infrastructure', enabled: false },
  { name: 'presentation', path: 'src/presentation', enabled: false },
]

/**
 * The ENABLED layers that discovered zero source files.
 *
 * See {@link CoverageDiscoveryError} for why an empty layer is a failure and
 * not a pass. Exported so every caller applies the same guard — the standalone
 * CI shim, the in-process `bun run quality` gate, and {@link enforce} — rather
 * than each re-deriving it, which is how the in-process gate came to have no
 * guard at all.
 */
export const emptyLayers = (
  results: readonly CoverageResult[],
  layers: readonly LayerConfig[]
): readonly string[] =>
  results
    .filter(
      (result) =>
        layers.find((layer) => layer.name === result.layer)?.enabled === true &&
        result.sourceFiles === 0
    )
    .map((result) => result.layer)

/**
 * Check if a file should be excluded from coverage
 */
const shouldExclude = (filePath: string): boolean => {
  return EXCLUDE_PATTERNS.some((pattern) => pattern.test(filePath))
}

/**
 * Get the expected test file path for a source file
 */
const getTestFilePath = (sourceFile: string): string => {
  // Replace .ts with .test.ts (or .tsx with .test.tsx)
  if (sourceFile.endsWith('.tsx')) {
    return sourceFile.replace(/\.tsx$/, '.test.tsx')
  }
  return sourceFile.replace(/\.ts$/, '.test.ts')
}

/**
 * Live Coverage Service Implementation
 */
export const CoverageServiceLive = Layer.effect(
  CoverageService,
  Effect.gen(function* () {
    const fs = yield* FileSystemService

    const checkLayer = (layer: LayerConfig): Effect.Effect<CoverageResult, never> =>
      Effect.gen(function* () {
        if (!layer.enabled) {
          return {
            layer: layer.name,
            sourceFiles: 0,
            testedFiles: 0,
            coverage: 100,
            missingTests: [],
          }
        }

        // A glob that FAILS yields the same empty list as a layer with no
        // source files — and an empty layer reports 100 % coverage a few lines
        // below. That is a false green over a corpus this never read, so the
        // cause is logged BEFORE the swallow (a tap after it observes nothing).
        const listLayer = (pattern: string) =>
          fs.glob(pattern).pipe(
            Effect.tapCause((cause) =>
              Effect.logWarning(`coverage: ${pattern} could not be listed — ${String(cause)}`)
            ),
            Effect.orElseSucceed(() => [] as readonly string[])
          )

        // Find all source files in the layer
        const allFiles = yield* listLayer(`${layer.path}/**/*.ts`)

        // Also check for .tsx files
        const tsxFiles = yield* listLayer(`${layer.path}/**/*.tsx`)

        const sourceFiles = [...allFiles, ...tsxFiles].filter((f) => !shouldExclude(f))

        // Check which source files have corresponding test files.
        //
        // BOUNDED-CONCURRENT, not sequential. This was a `for` loop awaiting
        // one `access(2)` at a time over ~900 files — roughly a thousand
        // round-trips serialised end to end for a question every one of which
        // is independent. 32 is a filesystem-friendly fan-out: enough to keep
        // the syscall queue full, not so much that it starves the rest of the
        // pipeline of file descriptors.
        const presence = yield* Effect.forEach(
          sourceFiles,
          (sourceFile) =>
            Effect.map(fs.exists(getTestFilePath(sourceFile)), (hasTest) => ({
              sourceFile,
              hasTest,
            })),
          { concurrency: 32 }
        )

        const missingTests = presence.filter((p) => !p.hasTest).map((p) => p.sourceFile)
        const testedCount = presence.length - missingTests.length

        const coverage = sourceFiles.length > 0 ? (testedCount / sourceFiles.length) * 100 : 100

        return {
          layer: layer.name,
          sourceFiles: sourceFiles.length,
          testedFiles: testedCount,
          coverage: Math.round(coverage * 10) / 10, // Round to 1 decimal
          missingTests,
        }
      })

    const checkAll = (
      layers: readonly LayerConfig[]
    ): Effect.Effect<readonly CoverageResult[], never> =>
      Effect.forEach(layers, checkLayer, { concurrency: 'unbounded' })

    const enforce = (
      layers: readonly LayerConfig[]
    ): Effect.Effect<void, CoverageCheckError | CoverageDiscoveryError> =>
      Effect.gen(function* () {
        const results = yield* checkAll(layers)

        // Vacuity FIRST. A layer that discovered nothing has no missing tests
        // either, so checking the two in the other order reports the gate as
        // clean over a corpus it never read.
        const empty = emptyLayers(results, layers)
        if (empty.length > 0) {
          return yield* new CoverageDiscoveryError({ layers: empty })
        }

        // Find first enabled layer with missing tests
        for (const result of results) {
          const layerConfig = layers.find((l) => l.name === result.layer)
          if (layerConfig?.enabled && result.missingTests.length > 0) {
            return yield* new CoverageCheckError({
              missingTests: result.missingTests,
              layer: result.layer,
            })
          }
        }
      })

    return CoverageService.of({
      checkLayer,
      checkAll,
      enforce,
    })
  })
)

/**
 * Helper functions for common operations
 */

/**
 * Check coverage for a single layer
 * @public
 */
export const checkLayer = (layer: LayerConfig) =>
  CoverageService.pipe(Effect.flatMap((s) => s.checkLayer(layer)))

/**
 * Check coverage for all layers
 * @public
 */
export const checkAll = (layers: readonly LayerConfig[]) =>
  CoverageService.pipe(Effect.flatMap((s) => s.checkAll(layers)))

/**
 * Enforce coverage (fail if missing tests in enabled layers)
 * @public
 */
export const enforce = (layers: readonly LayerConfig[]) =>
  CoverageService.pipe(Effect.flatMap((s) => s.enforce(layers)))

/**
 * Get default layer configurations
 * @public
 */
export const getDefaultLayers = () => DEFAULT_LAYERS
