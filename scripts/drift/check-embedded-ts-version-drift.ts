/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Drift sentinel for the embedded TypeScript standard-library corpus.
 *
 * Background
 * ----------
 * The standalone binary's `runTypescript` validator type-checks user
 * `execute()` bodies against a 3.9 MB `lib.*.d.ts` corpus that
 * `scripts/build/generate-embedded-ts-lib-types.ts` embeds into the binary at
 * build time. A `typescript` bump in `package.json` + `bun.lock` that is NOT
 * accompanied by a fresh corpus regeneration leaves the binary running new
 * compiler semantics against OLD stdlib types — subtle, late-binding failures
 * (`Record<K,V>` / `Partial<T>` / new ES intrinsics behave incorrectly).
 *
 * This sentinel closes that gap by failing CI the moment the two versions
 * diverge.
 *
 * Contract
 * --------
 * - Reads the resolved `typescript@X.Y.Z` version from `bun.lock`.
 * - Reads the `SOVRIUM_TS_LIB_VERSION: X.Y.Z` sentinel comment from
 *   `src/infrastructure/automations/typescript-validator/embedded-ts-lib-types.generated.ts`.
 * - Exits 0 (clean stderr) when they match.
 * - Exits 1 with a diagnostic on stderr including BOTH the offending version
 *   AND the regenerate command when they diverge.
 *
 * Honours a `CWD_OVERRIDE` env var so a spec can point the checker at a
 * temp tree without `cd`-ing the process; in the absence of the override it
 * resolves paths from `process.cwd()` so the script works equally well when
 * invoked from anywhere via an absolute path (the e2e fixture does both).
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import type { DriftOutcome } from '../lib/drift-types'

interface VersionPair {
  readonly lockfileVersion: string
  readonly sentinelVersion: string | null
}

const REGENERATE_COMMAND = 'bun run scripts/build/generate-embedded-ts-lib-types.ts'

/**
 * Resolve the project root the script should operate against. Honours
 * `CWD_OVERRIDE` (used by the e2e spec to point the script at a temp tree
 * containing a tampered generated file) and otherwise falls back to
 * `process.cwd()`.
 */
const resolveProjectRoot = (): string => process.env['CWD_OVERRIDE'] ?? process.cwd()

/**
 * Read the resolved `typescript@X.Y.Z` version from `bun.lock`. Matches the
 * canonical bun-lockfile `"typescript": ["typescript@X.Y.Z", …]` shape — the
 * anchored `"typescript":` key prevents matching `@typescript-eslint/*` rows.
 */
const readLockfileVersion = async (root: string): Promise<string> => {
  const body = await readFile(join(root, 'bun.lock'), 'utf8')
  const match = body.match(/"typescript":\s*\[\s*"typescript@([0-9]+\.[0-9]+\.[0-9]+)"/)
  if (match === null) {
    // top-level CLI error path — `functional/no-throw-statements` is off for scripts/
    throw new Error('could not find resolved typescript@X.Y.Z entry in bun.lock')
  }
  return match[1]!
}

/**
 * Read the `SOVRIUM_TS_LIB_VERSION: X.Y.Z` sentinel from the generated file.
 * Returns `null` when the sentinel is missing — a freshly-cloned repo on an
 * older commit that pre-dates the sentinel would surface as a clear "missing
 * sentinel" diagnostic rather than silently passing.
 */
const readSentinelVersion = async (root: string): Promise<string | null> => {
  const body = await readFile(
    join(
      root,
      'src',
      'infrastructure',
      'automations',
      'typescript-validator',
      'embedded-ts-lib-types.generated.ts'
    ),
    'utf8'
  ).catch(() => '')
  const match = body.match(/SOVRIUM_TS_LIB_VERSION:\s*([0-9]+\.[0-9]+\.[0-9]+)/)
  return match === null ? null : match[1]!
}

const collectVersions = async (root: string): Promise<VersionPair> => {
  const [lockfileVersion, sentinelVersion] = await Promise.all([
    readLockfileVersion(root),
    readSentinelVersion(root),
  ])
  return { lockfileVersion, sentinelVersion }
}

/**
 * Run the embedded-TS-lib drift check and return a structured outcome. Consumed
 * by the `check-drift.ts` orchestrator. Honours the `CWD_OVERRIDE ?? cwd`
 * root-resolution contract (a spec points this at a tampered temp tree) via the
 * default `root`. The failure `report` strings are byte-identical to the
 * original stderr output because `specs/infrastructure/quality-pipeline.spec.ts`
 * asserts them verbatim.
 */
export const runEmbeddedTsDrift = async (
  root: string = resolveProjectRoot()
): Promise<DriftOutcome> => {
  const { lockfileVersion, sentinelVersion } = await collectVersions(root)

  if (sentinelVersion === null) {
    return {
      ok: false,
      report:
        `[ts-lib-drift] embedded-ts-lib-types.generated.ts is missing the ` +
        `SOVRIUM_TS_LIB_VERSION sentinel. Regenerate via:\n  ${REGENERATE_COMMAND}`,
    }
  }

  if (sentinelVersion !== lockfileVersion) {
    return {
      ok: false,
      report:
        `[ts-lib-drift] TypeScript stdlib drift: ` +
        `bun.lock has typescript@${lockfileVersion} but the embedded corpus ` +
        `sentinel says ${sentinelVersion}. The standalone binary's runTypescript ` +
        `validator would type-check against the OLD ${sentinelVersion} stdlib. ` +
        `Regenerate via:\n  ${REGENERATE_COMMAND}`,
    }
  }

  return {
    ok: true,
    report: `[ts-lib-drift] embedded TypeScript stdlib in sync (typescript@${lockfileVersion}).`,
  }
}

// Only run when executed directly (not when imported by the check-drift.ts
// orchestrator or the quality-pipeline spec's in-process paths). The spec that
// spawns this file asserts the exit code (1) + stderr text below.
if (import.meta.main) {
  runEmbeddedTsDrift()
    .then((outcome) => {
      if (!outcome.ok) {
        printStderr(outcome.report)
        process.exit(1)
      }
    })
    .catch((error: unknown) => {
      printStderr(
        `[ts-lib-drift] check failed: ${error instanceof Error ? error.message : String(error)}`
      )
      process.exit(1)
    })
}
