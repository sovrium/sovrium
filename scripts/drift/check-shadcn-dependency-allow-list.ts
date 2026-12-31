#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shadcn Dependency Allow-List (ADR-045), on the lockfile. The import half is
 * `no-restricted-imports` in `eslint/infrastructure.config.ts`.
 *
 * Base UI is the primitive layer. cmdk depends on `@radix-ui/react-dialog` and
 * friends, and that is the ONE sanctioned way Radix reaches `bun.lock`:
 *
 *   (a) DIRECT — no workspace in `bun.lock` declares an `@radix-ui/*`
 *       dependency of its own (the root `package.json`, `desktop/`).
 *   (b) TRANSITIVE — every package that depends on an `@radix-ui/*` package is
 *       `cmdk` or another `@radix-ui/*` package. A second library dragging
 *       Radix in is a decision, not an accident, and lands here first.
 *
 * Correct whether or not cmdk is installed: with no Radix in the lockfile both
 * clauses hold trivially, and the census says so.
 *
 * Skip flag: `--skip-shadcn-dependency-allow-list`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

export const LOCKFILE = 'bun.lock'

/** The packages allowed to depend on `@radix-ui/*`, besides Radix itself. */
export const RADIX_CARRIERS: readonly string[] = ['cmdk']

const isRadix = (name: string): boolean => name.startsWith('@radix-ui/')

type DepMap = Readonly<Record<string, string>>

interface LockShape {
  readonly workspaces?: Readonly<Record<string, Readonly<Record<string, DepMap | unknown>>>>
  readonly packages?: Readonly<Record<string, readonly unknown[]>>
}

const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']

/** The dependency names a lockfile entry or workspace object declares. Pure. */
const depNames = (record: unknown): readonly string[] => {
  if (record === null || typeof record !== 'object') return []
  return DEP_FIELDS.flatMap((field) => {
    const deps = (record as Record<string, unknown>)[field]
    return deps !== null && typeof deps === 'object' ? Object.keys(deps) : []
  })
}

/** The package NAME of a `packages` key (`cmdk/@radix-ui/x` → `@radix-ui/x`). Pure. */
const nameOfKey = (key: string): string => {
  const parts = key.split('/')
  const last = parts.at(-1) ?? key
  const prev = parts.at(-2)
  return prev?.startsWith('@') === true ? `${prev}/${last}` : last
}

export const evaluateAllowList = (lock: LockShape): DriftOutcome & { readonly radix: number } => {
  const findings: string[] = []
  for (const [workspace, record] of Object.entries(lock.workspaces ?? {})) {
    for (const dep of depNames(record).filter(isRadix)) {
      findings.push(
        `  (a) DIRECT: workspace "${workspace || '(root)'}" depends on ${dep}. Base UI is the ` +
          'primitive layer; Radix may arrive only through cmdk.'
      )
    }
  }
  let radix = 0
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    const name = nameOfKey(key)
    if (isRadix(name)) radix += 1
    const meta = entry[2]
    const radixDeps = depNames(meta).filter(isRadix)
    if (radixDeps.length === 0 || isRadix(name) || RADIX_CARRIERS.includes(name)) continue
    findings.push(
      `  (b) TRANSITIVE: ${name} depends on ${radixDeps.join(', ')}. Only ` +
        `${RADIX_CARRIERS.join(', ')} may carry Radix (ADR-045 gate 3).`
    )
  }
  if (findings.length === 0) {
    return { ok: true, radix, report: `Radix in ${LOCKFILE}: ${radix} package(s), all via cmdk.` }
  }
  return {
    ok: false,
    radix,
    report: [`Shadcn dependency allow-list: ${findings.length} finding(s).`, '', ...findings].join(
      '\n'
    ),
  }
}

export const runShadcnDependencyAllowList = (): DriftOutcome => {
  const lock = Bun.JSONC.parse(readFileSync(join(REPO_ROOT, LOCKFILE), 'utf8')) as LockShape
  const outcome = evaluateAllowList(lock)
  censusLine('Shadcn Dependency Allow-List', [
    `${Object.keys(lock.packages ?? {}).length} lockfile package(s) read`,
    `${outcome.radix} @radix-ui/* package(s), carriers allowed: ${RADIX_CARRIERS.join(', ')}`,
    'the import half is no-restricted-imports (eslint/infrastructure.config.ts)',
  ])
  return { ok: outcome.ok, report: outcome.report }
}

if (import.meta.main) {
  const outcome = runShadcnDependencyAllowList()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
