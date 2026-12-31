/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stale-binary half of `bun test:e2e:domain` (`scripts/dev/e2e-run.ts`):
 * refuse a sweep up front when a spec it runs needs the compiled `./sovrium`
 * and that binary is not built from this tree at HEAD.
 *
 * A sweep over a `./sovrium` older than the sources goes red for that reason
 * alone, and late, after the servers have booted. A spec that
 * needs a current binary says so by calling the harness's own question,
 * `compiledBinaryFreshness()` (`specs/fixtures/cli.ts`), so that call IS the
 * marker read here: no list to keep. The `@packaging` tier is left out, since
 * `specs/global-setup.ts` already rebuilds a stale binary for it
 * (`ensureBinaryForTestRun`).
 *
 * Cost: a domain whose spec files never name the marker pays one text read of
 * those files (the cap read has already done the same) and never hashes the
 * build inputs; the seconds-long hash runs only when a binary-dependent spec is
 * in the sweep. Opt out with `SOVRIUM_SKIP_BINARY_BUILD=1`, the opt-out of the
 * packaging tier's gate: the step then skips with the rebuild hint.
 */

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { checkBinaryFreshness } from '../build/binary-build-stamp'
import { PACKAGING_SPEC_DIR } from '../build/ensure-binary'
import { walkSync } from '../lib/drift/walk'
import type { BinaryFreshness } from '../build/binary-build-stamp'

/** The call by which a spec asks for a binary built from this tree. */
const BINARY_MARKER = /\bcompiledBinaryFreshness\s*\(/

/** The command a stale binary is fixed with. */
export const REBUILD_COMMAND = 'bun run build:binary'

/** Playwright flags that run nothing, so a stale binary cannot redden them. */
const NON_RUNNING_FLAGS = new Set(['--list', '--help', '-h'])

/** Is this spec text one a sweep runs (`@regression`) and that needs a current binary? */
export const needsCompiledBinary = (source: string): boolean =>
  source.includes('@regression') && BINARY_MARKER.test(source)

/**
 * The `@regression` spec files under `specs/<domain>/` that need a current
 * binary, repo-relative; the packaging tier excluded (its setup rebuilds).
 */
export function binaryDependentSpecs(repoRoot: string, domain: string): readonly string[] {
  return walkSync({ root: join(repoRoot, 'specs', domain), extensions: ['.spec.ts'] })
    .map((absolute) => ({ absolute, path: relative(repoRoot, absolute).split('\\').join('/') }))
    .filter(({ path }) => !path.startsWith(`${PACKAGING_SPEC_DIR}/`))
    .filter(({ absolute }) => needsCompiledBinary(readFileSync(absolute, 'utf8')))
    .map(({ path }) => path)
}

export interface BinaryGateInput {
  readonly domain: string
  /** The binary-dependent specs of the sweep ({@link binaryDependentSpecs}). */
  readonly dependents: readonly string[]
  /** The Playwright arguments after the directory. */
  readonly rest: readonly string[]
  readonly env: NodeJS.ProcessEnv
  /** Asked only when a dependent spec is in the sweep: it hashes the build inputs. */
  readonly freshness: () => BinaryFreshness
}

/** Why the sweep must not start, or `undefined` when it may. */
export function staleBinaryRefusal(input: BinaryGateInput): string | undefined {
  if (input.dependents.length === 0) return undefined
  if (input.env['SOVRIUM_SKIP_BINARY_BUILD'] === '1') return undefined
  if (input.rest.some((arg) => NON_RUNNING_FLAGS.has(arg))) return undefined
  const freshness = input.freshness()
  if (freshness.current) return undefined
  const listed = input.dependents.slice(0, 5).map((file) => `    ${file}`)
  const more = input.dependents.length > 5 ? [`    … and ${input.dependents.length - 5} more`] : []
  return [
    `e2e-run: specs/${input.domain} runs ${input.dependents.length} spec file(s) that need ` +
      `the compiled ./sovrium, and it is stale: ${freshness.reason}.`,
    ...listed,
    ...more,
    `  Rebuild it, then sweep again:  ${REBUILD_COMMAND}`,
    '  (SOVRIUM_SKIP_BINARY_BUILD=1 sweeps anyway; those steps then skip with the rebuild hint.)',
  ].join('\n')
}

/** {@link staleBinaryRefusal} for a parsed `--domain` request, against the real `./sovrium`. */
export const domainBinaryRefusal = (
  repoRoot: string,
  request: { readonly domain: string; readonly rest: readonly string[] },
  env: NodeJS.ProcessEnv
): string | undefined =>
  staleBinaryRefusal({
    domain: request.domain,
    dependents: binaryDependentSpecs(repoRoot, request.domain),
    rest: request.rest,
    env,
    freshness: checkBinaryFreshness,
  })
