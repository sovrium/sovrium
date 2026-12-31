#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Propagate the root `package.json` version into the desktop shell's manifests.
 *
 * Run by BOTH release paths, and by a human after a hand-edit:
 *
 *   - `scripts/release/release-files.ts`               (CI and manual release)
 *   - `bun run scripts/release/sync-desktop-version.ts` (by hand)
 *
 * With no arguments it reads the version from the root `package.json`, which is
 * what both release paths want: they have already written the new number there,
 * and passing it again would create a second place for the two to disagree.
 * `--version X.Y.Z` overrides, for the case where the sync has to run BEFORE the
 * root manifest is written.
 *
 * ## Why this is a script and not four lines of `jq` in the workflow
 *
 * Three of the four targets are not JSON. `Cargo.toml`'s `version` key appears
 * once per dependency table, and `Cargo.lock` holds one `[[package]]` block per
 * crate in the graph — several hundred for a Tauri app. A `sed` that rewrites
 * "the version line" hits the wrong one in both files, and does so silently.
 * Every rewrite here therefore asserts it matched EXACTLY once and throws
 * otherwise, which turns a mis-anchored pattern into a failed release step
 * rather than a wrong number in a shipped installer.
 *
 * ## Why `cargo` is never invoked
 *
 * `cargo update -p sovrium-desktop` would be the idiomatic way to move the
 * lockfile entry, and it is deliberately not used: a release should
 * not need a Rust toolchain. A text rewrite of one
 * `version =` line inside one `[[package]]` block is exactly what cargo would
 * have written, needs no toolchain, and leaves every other byte of the lockfile
 * untouched — which is what keeps the next `cargo check --locked` from
 * producing a spurious diff.
 *
 * Absent `desktop/`, this exits 0 having done nothing and says so. The release
 * plumbing lands before the scaffold, so a no-op is the correct behaviour during
 * that window — and `Desktop Version Drift` is the gate that notices if the
 * scaffold arrives and the sync does not.
 *
 * Exit codes: 0 synced (or nothing to sync), 1 a rewrite refused.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  DESKTOP_CARGO_LOCK,
  DESKTOP_CARGO_TOML,
  DESKTOP_PACKAGE_JSON,
  desktopScaffoldPresence,
  DESKTOP_VERSION_FILES,
  extractPackageJsonVersion,
  rewriteCargoLockVersion,
  rewriteCargoTomlVersion,
  rewriteJsonVersion,
  ROOT_PACKAGE_JSON,
} from '../lib/desktop-version'

const ROOT = resolve(import.meta.dir, '..', '..')

/** The three files this script WRITES. `tauri.conf.json` is an indirection, not a number. */
const WRITERS: readonly {
  readonly file: string
  readonly rewrite: (content: string, version: string) => string
}[] = [
  {
    file: DESKTOP_PACKAGE_JSON,
    rewrite: (content, version) => rewriteJsonVersion(content, version, DESKTOP_PACKAGE_JSON),
  },
  { file: DESKTOP_CARGO_TOML, rewrite: rewriteCargoTomlVersion },
  { file: DESKTOP_CARGO_LOCK, rewrite: rewriteCargoLockVersion },
]

/** Resolve the version to write: `--version` if given, else the root manifest's. */
export const resolveTargetVersion = (argv: readonly string[], root: string): string => {
  const index = argv.indexOf('--version')
  const explicit = index === -1 ? undefined : argv[index + 1]
  if (explicit !== undefined) return explicit

  const rootManifest = join(root, ROOT_PACKAGE_JSON)
  if (!existsSync(rootManifest)) {
    throw new Error(`No ${ROOT_PACKAGE_JSON} at ${root} and no --version given.`)
  }
  const extraction = extractPackageJsonVersion(
    readFileSync(rootManifest, 'utf8'),
    ROOT_PACKAGE_JSON
  )
  if (!extraction.ok) throw new Error(extraction.reason)
  return extraction.version
}

/** Rewrite every desktop manifest. Returns the files actually changed. */
export const syncDesktopVersion = (version: string, root: string = ROOT): readonly string[] => {
  const written: string[] = []
  for (const { file, rewrite } of WRITERS) {
    const full = join(root, file)
    const before = readFileSync(full, 'utf8')
    const after = rewrite(before, version)
    if (after === before) continue
    writeFileSync(full, after)
    written.push(file)
  }
  return written
}

const main = (): number => {
  const { present } = desktopScaffoldPresence(ROOT)
  if (present.length === 0) {
    console.log(
      `sync-desktop-version: no desktop scaffold (none of ${DESKTOP_VERSION_FILES.join(', ')}); nothing to sync.`
    )
    return 0
  }

  try {
    const version = resolveTargetVersion(Bun.argv.slice(2), ROOT)
    const written = syncDesktopVersion(version, ROOT)
    console.log(
      written.length === 0
        ? `sync-desktop-version: every desktop manifest already declares ${version}.`
        : `sync-desktop-version: set ${version} in ${written.join(', ')}.`
    )
    return 0
  } catch (error) {
    printStderr(
      `sync-desktop-version REFUSED: ${error instanceof Error ? error.message : String(error)}\n` +
        '  A rewrite that cannot find its anchor does nothing and reports success, which is how\n' +
        '  an installer ships with last release’s version. Fix the anchor rather than the number.'
    )
    return 1
  }
}

if (import.meta.main) {
  process.exit(main())
}
