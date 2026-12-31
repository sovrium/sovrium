/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Test File Presence gate — standalone CLI front door.
 *
 * ## Why this file exists
 *
 * The gate itself is `CoverageService.checkAll(DEFAULT_LAYERS)` and runs inside
 * `scripts/quality/check-quality.ts` (§ `runTestFilePresenceCheck`). That is an
 * IN-PROCESS Effect with no command-line entry point, and CI deliberately
 * invokes the individual quality targets rather than `bun run quality`, so it
 * needs one.
 *
 * This shim adds nothing to the gate. It runs the same service over the same
 * `DEFAULT_LAYERS` and applies the same failure predicate (`missingTests`
 * non-empty on an enabled layer), so that `.github/workflows/ci.yml` can
 * spawn it as one step.
 *
 * ## The invariant, restated
 *
 * Every source file in an ENABLED layer (today: `src/domain` only — the other
 * three are disabled per the Testing Trophy, ADR-010) must have a co-located
 * `*.test.ts` sibling. This is a FILE-PRESENCE invariant, not a line/branch
 * coverage threshold: a present-but-empty test file satisfies it.
 *
 * ## Silent-success guard
 *
 * `checkAll` reports "0 missing" just as happily when it scanned 0 source files
 * as when it scanned 900 and found them all tested. A layer path that moves, a
 * checkout that lands the tree somewhere unexpected, or a glob that stops
 * matching would all turn this gate green while checking nothing — the same
 * failure shape as the `Checked 0 files out of` hole guarded in the Effect
 * Diagnostics CI step. So an enabled layer that yields ZERO source files is a
 * hard failure here, not a pass.
 *
 * Usage: `bun run scripts/quality/check-test-file-presence.ts`
 */

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  CoverageService,
  CoverageServiceLive,
  DEFAULT_LAYERS,
  emptyLayers,
} from '../lib/effect/coverage-service'
import { FileSystemServiceLive } from '../lib/effect/file-system-service'

const MAX_LISTED = 20

const program = Effect.gen(function* () {
  const coverage = yield* CoverageService
  const results = yield* coverage.checkAll(DEFAULT_LAYERS)

  const enabled = results.filter(
    (r) => DEFAULT_LAYERS.find((l) => l.name === r.layer)?.enabled === true
  )

  // Guard 1: the gate must have SOMETHING to enforce. Zero enabled layers means
  // the configuration was emptied, not that the codebase is clean.
  if (enabled.length === 0) {
    printStderr(
      'Test File Presence: no ENABLED layer in DEFAULT_LAYERS — the gate would ' +
        'pass vacuously.\n  Re-enable a layer in scripts/lib/effect/coverage-service.ts ' +
        'or delete this gate deliberately.'
    )
    return 1
  }

  // Guard 2: an enabled layer that discovers no source files means discovery
  // broke (moved path, bad glob, partial checkout), not that the layer is empty.
  //
  // The PREDICATE lives in `CoverageService` beside the check it guards, so that
  // `bun run quality`'s in-process gate applies the same one.
  const empty = emptyLayers(results, DEFAULT_LAYERS)
  if (empty.length > 0) {
    printStderr(
      `Test File Presence: ${empty.join(', ')} discovered 0 source files — the gate checked nothing.\n` +
        '  Expected a non-empty layer. Fix discovery (layer path / exclude patterns) ' +
        'rather than trusting this green.'
    )
    return 1
  }

  const failures = enabled.filter((r) => r.missingTests.length > 0)

  if (failures.length === 0) {
    for (const r of enabled) {
      console.log(
        `Test File Presence: ${r.layer} — ${r.testedFiles}/${r.sourceFiles} source file(s) have a co-located *.test.ts`
      )
    }
    return 0
  }

  printStderr('Test File Presence: source files without a co-located *.test.ts sibling:\n')
  for (const failure of failures) {
    printStderr(`  ${failure.layer}/ — ${failure.missingTests.length} missing:`)
    for (const file of failure.missingTests.slice(0, MAX_LISTED)) {
      printStderr(`    - ${file}`)
    }
    if (failure.missingTests.length > MAX_LISTED) {
      printStderr(`    … and ${failure.missingTests.length - MAX_LISTED} more`)
    }
  }
  printStderr(
    '\nEvery src/domain source file needs a co-located *.test.ts (presence, not coverage —\n' +
      'see ADR-010, Testing Trophy). Add the sibling test file, or exclude the source file\n' +
      'deliberately via EXCLUDE_PATTERNS in scripts/lib/effect/coverage-service.ts.'
  )
  return 1
})

const CoverageLayer = CoverageServiceLive.pipe(Layer.provide(FileSystemServiceLive))

if (import.meta.main) {
  process.exit(await Effect.runPromise(program.pipe(Effect.provide(CoverageLayer))))
}
