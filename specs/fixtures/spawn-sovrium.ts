/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE place the E2E harness decides what runs the Sovrium CLI.
 *
 * Every fixture that starts a child Sovrium (a server, a `build`, a `schema`,
 * an `mcp` session) takes its argv prefix from {@link resolveServerCommand}
 * instead of spelling `['bun', 'run', 'src/cli/index.ts']` itself. Two answers:
 *
 * - **source** (default): `bun run <repo>/src/cli/index.ts`. The entry is
 *   absolute, so a child started with another `cwd` still finds it.
 * - **binary**: the compiled executable named by `SOVRIUM_E2E_BINARY`, when that
 *   variable is set AND the file is executable AND it was compiled from the tree as it
 *   stands now. A spawned boot is faster from the binary than from source.
 *
 * ## A stale binary is a hard failure, never a fallback
 *
 * A binary compiled before a `src/` change validates OLD code behind a green
 * run, which is the worst outcome this harness can produce. So when the
 * variable is set and the build stamp (`scripts/build/binary-build-stamp.ts`,
 * the same signal the `@packaging` gate reads) does not match the tree, the
 * run stops with the rebuild command. It never rebuilds inside a test, and it
 * never quietly drops back to source: a quiet fallback would make "ran on the
 * binary" unfalsifiable.
 *
 * Verification costs one input fingerprint (~420 ms). `specs/global-setup.ts`
 * pays it once per run and exports {@link E2E_BINARY_VERIFIED_ENV}, which every
 * worker inherits; a process that did not get the marker verifies once itself.
 *
 * ## Pinning a file to source
 *
 * Some behaviour only exists in the source runtime: sqlite-vec acceleration (a compiled
 * binary never loads a native SQLite extension, Bun #30717, so the engine
 * short-circuits on `isCompiled` on every platform), anything asserting a `src/` path
 * in a stack (the binary's frames are `/$bunfs/root/…`; `OBS-ERROR-007` is such a
 * spec), and `bun --watch`. Such a file pins itself with `test.use({ serverRuntime:
 * 'source' })`; the fixture calls {@link pinServerRuntime} around each test, and every
 * helper here reads it.
 */

import { accessSync, constants, realpathSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import {
  BINARY_PATH,
  PROJECT_ROOT,
  checkBinaryFreshness,
} from '../../scripts/build/binary-build-stamp'
import type { BinaryFreshness } from '../../scripts/build/binary-build-stamp'

/** Names the compiled binary the harness should spawn instead of source. */
export const E2E_BINARY_ENV = 'SOVRIUM_E2E_BINARY'

/**
 * Set by `specs/global-setup.ts` to the absolute binary path it verified, so a
 * worker does not re-hash the whole input tree before its first boot.
 */
export const E2E_BINARY_VERIFIED_ENV = 'SOVRIUM_E2E_BINARY_VERIFIED'

/**
 * Which runtime a spawned Sovrium uses.
 *
 * - `'auto'`: the binary when `SOVRIUM_E2E_BINARY` is set, otherwise source.
 * - `'source'`: always `bun run src/cli/index.ts`, whatever the environment says.
 */
export type ServerRuntime = 'auto' | 'source'

/** The CLI entry point, absolute so a child with its own `cwd` still finds it. */
export const SOURCE_CLI_ENTRY = join(PROJECT_ROOT, 'src', 'cli', 'index.ts')

const SOURCE_COMMAND: readonly string[] = ['bun', 'run', SOURCE_CLI_ENTRY]

const REBUILD_HINT = `Rebuild with \`bun run build:binary\`, or unset ${E2E_BINARY_ENV} to run from source.`

/**
 * The absolute binary path `SOVRIUM_E2E_BINARY` names, or `undefined` when the
 * variable is unset or blank. A relative value resolves against the repository
 * root, which is also Playwright's working directory.
 */
export function e2eBinaryPath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = env[E2E_BINARY_ENV]?.trim()
  if (raw === undefined || raw === '') return undefined
  return isAbsolute(raw) ? raw : resolve(PROJECT_ROOT, raw)
}

/** What {@link binaryVerdict} needs to know about a candidate binary. */
export interface BinaryFacts {
  readonly path: string
  readonly executable: boolean
  /** Is this the file the build stamp describes (`<repo>/sovrium`)? */
  readonly isStampedPath: boolean
  /** Only read when the two facts above hold, so it may be computed lazily. */
  readonly freshness: () => BinaryFreshness
}

export type BinaryVerdict =
  { readonly ok: true; readonly reason: string } | { readonly ok: false; readonly message: string }

/**
 * May the harness spawn this binary? Pure over its facts, so every refusal is
 * unit-testable without a compiled artefact.
 */
export function binaryVerdict(facts: BinaryFacts): BinaryVerdict {
  if (!facts.executable) {
    return {
      ok: false,
      message: `${E2E_BINARY_ENV}=${facts.path} is not an executable file. ${REBUILD_HINT}`,
    }
  }
  if (!facts.isStampedPath) {
    return {
      ok: false,
      message:
        `${E2E_BINARY_ENV}=${facts.path} cannot be checked for freshness: the build stamp ` +
        `describes ${BINARY_PATH} only. Point ${E2E_BINARY_ENV} at ./sovrium.`,
    }
  }
  const freshness = facts.freshness()
  if (!freshness.current) {
    return {
      ok: false,
      message:
        `${E2E_BINARY_ENV}=${facts.path} is STALE (${freshness.reason}); the run would ` +
        `validate old code. ${REBUILD_HINT}`,
    }
  }
  return { ok: true, reason: freshness.reason }
}

const isExecutable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

const sameFile = (a: string, b: string): boolean => {
  try {
    return realpathSync(a) === realpathSync(b)
  } catch {
    return resolve(a) === resolve(b)
  }
}

/**
 * Verify the binary or throw with the rebuild command. Returns the freshness
 * reason, for a caller that prints which binary the run uses.
 */
export function assertE2eBinaryFresh(path: string): string {
  const verdict = binaryVerdict({
    path,
    executable: isExecutable(path),
    isStampedPath: sameFile(path, BINARY_PATH),
    freshness: checkBinaryFreshness,
  })
  if (!verdict.ok) throw new Error(verdict.message)
  return verdict.reason
}

/** The binary this process already verified, so it is hashed at most once. */
let verifiedInThisProcess: string | undefined

const ensureVerified = (path: string, env: NodeJS.ProcessEnv): void => {
  if (env[E2E_BINARY_VERIFIED_ENV] === path || verifiedInThisProcess === path) return
  assertE2eBinaryFresh(path)
  verifiedInThisProcess = path
}

/** The runtime the current test pinned; see {@link pinServerRuntime}. */
let pinnedRuntime: ServerRuntime = 'auto'

/**
 * Pin the runtime for the test about to run, and return the undo. A worker runs
 * one test at a time, so a module-level pin is exact; the fixture restores it
 * after every test so a pin never leaks into the next file.
 */
export function pinServerRuntime(runtime: ServerRuntime): () => void {
  const previous = pinnedRuntime
  pinnedRuntime = runtime
  return () => {
    pinnedRuntime = previous
  }
}

/**
 * The argv prefix that runs the Sovrium CLI; append the verb and its arguments.
 *
 * Throws when `SOVRIUM_E2E_BINARY` names a binary that is missing, not the
 * stamped `./sovrium`, or stale. See the module doc for why that is loud.
 */
export function resolveServerCommand(options?: {
  readonly runtime?: ServerRuntime
  readonly env?: NodeJS.ProcessEnv
}): readonly string[] {
  const env = options?.env ?? process.env
  const runtime = options?.runtime ?? pinnedRuntime
  const binary = runtime === 'auto' ? e2eBinaryPath(env) : undefined
  if (binary === undefined) return SOURCE_COMMAND
  ensureVerified(binary, env)
  return [binary]
}

/**
 * {@link resolveServerCommand} as `spawn`'s first two arguments, the verb's
 * arguments appended: `spawn(...sovriumArgv(['start', configPath]), options)`.
 */
export function sovriumArgv(
  args: readonly string[],
  options?: Parameters<typeof resolveServerCommand>[0]
): [command: string, args: readonly string[]] {
  const [command, ...prefix] = resolveServerCommand(options)
  // The prefix is never empty: SOURCE_COMMAND has three entries, the binary one.
  return [command ?? 'bun', [...prefix, ...args]]
}
