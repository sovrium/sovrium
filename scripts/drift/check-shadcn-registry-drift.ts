#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shadcn Registry Drift (ADR-045 D1).
 *
 * The default design is READ from a pinned copy of shadcn's registry, checked
 * in under `scripts/baselines/shadcn-registry/` with a `manifest.json`. This
 * gate holds that copy to three things, on the model of Vendored Snapshot
 * Drift (a pin held outside the file that declares it):
 *
 *   (1) PIN       — the `shadcn` devDependency version in `package.json` equals
 *                   the manifest's (`shadcn`, or `version`).
 *   (2) BYTES     — every file the manifest lists exists and its sha256 equals
 *                   the manifest's. A hand edit of upstream bytes fails here.
 *   (3) DERIVED — the six derivations (`OUTPUT_PATHS` of
 *                   `scripts/build/generate-default-design.ts`) are byte-equal to
 *                   a fresh transformer + generator run. The byte comparison is
 *                   Generated Assets Drift's (it regenerates under a save→restore
 *                   cycle and runs alone); this gate asserts that each derivation
 *                   is REGISTERED there, so none can fall out of that comparison.
 *                   ACTIVE only while the generator reads the snapshot: if its
 *                   source does not name `shadcn-registry`, the derivations do
 *                   not come from the snapshot and the clause abstains, loudly.
 *
 * MANIFEST SHAPE (written by `scripts/build/pull-shadcn-registry.ts`):
 *
 *   { "shadcn": "<version>", "pulledOn": "<date>",
 *     "files": [{ "file": "<path under the snapshot dir>", "source": "<url>",
 *                 "sha256": "<hex>", "bytes": <n> }] }
 *
 * `--update-manifest` is NOT this gate's: the pull script re-pulls at the
 * pinned version in the same commit as the version bump. A gate that can
 * rewrite what it compares against is a gate that can be talked out of a
 * finding.
 *
 * LOUD SKIP, never a silent pass: with no snapshot directory or no manifest,
 * the gate returns ok and prints an abstention on every run, orchestrated or
 * not.
 *
 * Skip flag: `--skip-shadcn-registry-drift`.
 * Exit code: 0 when the snapshot agrees (or is legitimately absent), 1 otherwise.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { printAbstention } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

const TAG = 'shadcn-registry-drift'

/** Repo-relative snapshot directory. */
export const SNAPSHOT_DIR = 'scripts/baselines/shadcn-registry'

/** The generator whose source must name the snapshot before clause (3) activates. */
export const GENERATOR_PATH = 'scripts/build/generate-default-design.ts'

/** The registry that byte-compares derivations. */
export const GENERATED_ASSETS_CHECK = 'scripts/drift/check-generated-assets-drift.ts'

/** The six derivations (mirrors `OUTPUT_PATHS` in the generator). */
export const DERIVATIONS: readonly string[] = [
  'src/domain/models/app/design/default-design.generated.ts',
  'src/infrastructure/css/theme/default-theme-layer.generated.ts',
  'src/presentation/design/tokens.generated.ts',
  'src/domain/models/app/design/inherited-tokens.generated.ts',
  'desktop/src/tokens.generated.css',
  'desktop/src/theme.generated.css',
]

export interface ManifestEntry {
  readonly file: string
  readonly sha256: string
}

export interface Manifest {
  readonly version: string
  readonly files: readonly ManifestEntry[]
}

/** Everything the pure evaluator needs. `undefined` manifest = no snapshot yet. */
export interface RegistryInput {
  readonly snapshotPresent: boolean
  readonly manifest: Manifest | undefined
  /** `undefined` when the manifest could not be parsed; the reason is here. */
  readonly manifestError?: string
  /** The `shadcn` devDependency, `undefined` when not installed. */
  readonly pinnedVersion: string | undefined
  /** file → sha256 of the bytes on disk; `undefined` when missing. */
  readonly actualHashes: ReadonlyMap<string, string | undefined>
  /** True once the generator reads the snapshot (clause 3 active). */
  readonly derivationsActive: boolean
  /** Derivations not registered in Generated Assets Drift (clause 3). */
  readonly unregisteredDerivations: readonly string[]
}

export const sha256 = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex')

/** Strip a semver range operator so `^4.21.4` compares to `4.21.4`. Pure. */
export const bareVersion = (spec: string): string => spec.trim().replace(/^[\^~=v]+/, '')

/** Parse a manifest, accepting `shadcn` or `version` for the pin. Pure. */
export const parseManifest = (raw: unknown): Manifest => {
  if (raw === null || typeof raw !== 'object') throw new Error('manifest is not an object')
  const record = raw as Record<string, unknown>
  const version = record['shadcn'] ?? record['version']
  if (typeof version !== 'string' || version === '') {
    throw new Error('manifest has no string `shadcn` (or `version`) field')
  }
  const { files } = record
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('manifest has no non-empty `files` array')
  }
  const entries = files.map((entry: unknown, index): ManifestEntry => {
    const e = (entry ?? {}) as Record<string, unknown>
    const file = e['file'] ?? e['path']
    const hash = e['sha256']
    if (typeof file !== 'string' || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
      throw new Error(`manifest files[${index}] needs a string \`file\` and a hex \`sha256\``)
    }
    return { file, sha256: hash }
  })
  return { version, files: entries }
}

export const evaluateShadcnRegistryDrift = (input: RegistryInput): DriftOutcome => {
  if (!input.snapshotPresent || (input.manifest === undefined && !input.manifestError)) {
    return {
      ok: true,
      report:
        `Shadcn Registry Drift SKIPPED: no ${SNAPSHOT_DIR}/manifest.json. ` +
        'Nothing was compared.',
    }
  }
  if (input.manifest === undefined) {
    return {
      ok: false,
      report: [
        `Shadcn registry drift: ${SNAPSHOT_DIR}/manifest.json is unreadable.`,
        `  ${input.manifestError ?? ''}`,
        '',
        '  Re-pull it: bun run pull:shadcn-registry',
      ].join('\n'),
    }
  }

  const findings: string[] = []
  const { manifest } = input

  if (input.pinnedVersion === undefined) {
    findings.push(
      `  (1) PIN: package.json declares no \`shadcn\` devDependency, but the snapshot was ` +
        `pulled at ${manifest.version}.`
    )
  } else if (bareVersion(input.pinnedVersion) !== bareVersion(manifest.version)) {
    findings.push(
      `  (1) PIN: package.json pins shadcn ${input.pinnedVersion}; the snapshot was pulled ` +
        `at ${manifest.version}. Bump both in one commit.`
    )
  }

  for (const entry of manifest.files) {
    const actual = input.actualHashes.get(entry.file)
    if (actual === undefined) {
      findings.push(`  (2) BYTES: ${SNAPSHOT_DIR}/${entry.file} is listed but MISSING.`)
    } else if (actual !== entry.sha256) {
      findings.push(
        `  (2) BYTES: ${SNAPSHOT_DIR}/${entry.file} sha256 ${actual.slice(0, 12)}… ≠ ` +
          `manifest ${entry.sha256.slice(0, 12)}… — upstream bytes were edited by hand.`
      )
    }
  }

  if (input.derivationsActive) {
    for (const file of input.unregisteredDerivations) {
      findings.push(
        `  (3) DERIVED: ${file} is not registered in ${GENERATED_ASSETS_CHECK}, so nothing ` +
          'compares it to a fresh transformer + generator run.'
      )
    }
  }

  if (findings.length === 0) {
    return {
      ok: true,
      report:
        `Shadcn registry snapshot agrees: shadcn ${manifest.version}, ` +
        `${manifest.files.length} file(s) hashed` +
        (input.derivationsActive ? `, ${DERIVATIONS.length} derivations registered.` : '.'),
    }
  }
  return {
    ok: false,
    report: [
      `Shadcn registry drift: ${findings.length} finding(s).`,
      '',
      ...findings,
      '',
      '  The snapshot is upstream bytes. Re-pull at the pinned version, in the same commit as',
      '  any version bump: bun run pull:shadcn-registry',
    ].join('\n'),
  }
}

// =============================================================================
// Filesystem shell
// =============================================================================

const readPinnedVersion = (root: string): string | undefined => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<
    string,
    Record<string, string> | undefined
  >
  return pkg['devDependencies']?.['shadcn'] ?? pkg['dependencies']?.['shadcn']
}

/** Read every input under `root` (the repository root, or a fixture root in the test). */
export const collectRegistryInput = (root: string): RegistryInput => {
  const snapshotDir = join(root, SNAPSHOT_DIR)
  const manifestPath = join(snapshotDir, 'manifest.json')
  const generatorPath = join(root, GENERATOR_PATH)
  const derivationsActive =
    existsSync(generatorPath) && readFileSync(generatorPath, 'utf8').includes('shadcn-registry')
  const assetsCheckPath = join(root, GENERATED_ASSETS_CHECK)
  const assetsSource = existsSync(assetsCheckPath) ? readFileSync(assetsCheckPath, 'utf8') : ''
  const unregisteredDerivations = DERIVATIONS.filter((file) => !assetsSource.includes(`'${file}'`))
  const base = {
    snapshotPresent: existsSync(snapshotDir),
    pinnedVersion: readPinnedVersion(root),
    derivationsActive,
    unregisteredDerivations,
  }
  if (!existsSync(manifestPath)) {
    return { ...base, manifest: undefined, actualHashes: new Map() }
  }
  let manifest: Manifest
  try {
    manifest = parseManifest(JSON.parse(readFileSync(manifestPath, 'utf8')))
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ...base, manifest: undefined, manifestError: reason, actualHashes: new Map() }
  }
  const actualHashes = new Map<string, string | undefined>(
    manifest.files.map((entry) => {
      const full = join(snapshotDir, entry.file)
      return [entry.file, existsSync(full) ? sha256(readFileSync(full)) : undefined]
    })
  )
  return { ...base, manifest, actualHashes }
}

/** Say out loud which clause did not run, on every run where it is true. */
const printRegistryAbstention = (input: RegistryInput): void => {
  if (input.manifest === undefined && input.manifestError === undefined) {
    printAbstention(
      TAG,
      `Shadcn Registry Drift NOT EVALUATED — ${SNAPSHOT_DIR}/manifest.json is absent, so ` +
        'neither the pin nor the hashes were compared.'
    )
    return
  }
  if (input.manifest !== undefined && !input.derivationsActive) {
    printAbstention(
      TAG,
      `Shadcn Registry Drift clause (3) NOT EVALUATED — ${GENERATOR_PATH} does not read the ` +
        'snapshot, so the six derivations do not derive from it. Pin and hashes DID run.'
    )
  }
}

export const runShadcnRegistryDrift = (
  root: string = resolve(import.meta.dir, '..', '..')
): DriftOutcome => {
  const input = collectRegistryInput(root)
  printRegistryAbstention(input)
  return evaluateShadcnRegistryDrift(input)
}

if (import.meta.main) {
  const outcome = runShadcnRegistryDrift()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
