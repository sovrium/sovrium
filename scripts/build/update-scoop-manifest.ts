/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Update Scoop Manifest - Generates a Scoop manifest from template + release checksums
 *
 * Fetches SHA256 checksum from a GitHub Release and produces a ready-to-commit
 * sovrium.json file for the sovrium/scoop-bucket repository. The hash is
 * written only after `fetchChecksum` proved it: a 64-hex digest equal to the
 * digest of the zip it downloaded, whose `.sig` verifies against an embedded
 * release key. Anything else exits 1 before a file is written. The template's
 * `autoupdate` names the per-version `.sha256` too, so a manifest Scoop
 * regenerates on its own never carries a URL without a hash.
 *
 * A local mode renders the manifest for an archive that is not published yet,
 * which is how the release smoke-tests a Scoop install before the bucket is
 * touched (`smoke-windows-install` in .github/workflows/release.yml):
 * `--archive` hashes a local zip instead of fetching the release's checksum,
 * and `--url` points the manifest at wherever that zip is served. Both are
 * required together, so a bucket manifest can never be rendered from a local
 * hash by accident: the release's own `update-scoop` passes neither.
 *
 * Usage:
 *   bun run scripts/build/update-scoop-manifest.ts --version 0.3.0
 *   bun run scripts/build/update-scoop-manifest.ts --version 0.3.0 --output sovrium.json
 *   bun run scripts/build/update-scoop-manifest.ts --version 0.3.0 --dry-run
 *   bun run scripts/build/update-scoop-manifest.ts --version 0.3.0 \
 *     --archive sovrium-0.3.0-windows-x64.zip --url http://127.0.0.1:8765/sovrium-0.3.0-windows-x64.zip
 */

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertNoUnresolvedChecksums, fetchChecksum } from '../lib/release-checksums'

const PROJECT_ROOT = join(import.meta.dir, '..', '..')
const TEMPLATE_PATH = join(PROJECT_ROOT, 'scripts', 'build', 'scoop', 'sovrium.json.template')

interface CliArgs {
  readonly version: string
  readonly output?: string
  readonly dryRun: boolean
  /** A local archive to hash instead of the published release's (local mode). */
  readonly archive?: string
  /** Where the manifest says that archive is served (local mode). */
  readonly url?: string
}

function parseArgs(): CliArgs {
  const args = Bun.argv.slice(2)
  const versionIdx = args.indexOf('--version')
  const outputIdx = args.indexOf('--output')
  const archiveIdx = args.indexOf('--archive')
  const urlIdx = args.indexOf('--url')
  const dryRun = args.includes('--dry-run')

  const version = versionIdx !== -1 ? args[versionIdx + 1] : undefined
  if (!version) {
    printStderr('Usage: bun run scripts/build/update-scoop-manifest.ts --version <ver>')
    process.exit(1)
  }

  const archive = archiveIdx !== -1 ? args[archiveIdx + 1] : undefined
  const url = urlIdx !== -1 ? args[urlIdx + 1] : undefined
  if ((archive === undefined) !== (url === undefined)) {
    printStderr('--archive and --url go together: a local archive and the URL it is served from.')
    process.exit(1)
  }

  return {
    version,
    output: outputIdx !== -1 ? args[outputIdx + 1] : undefined,
    dryRun,
    archive,
    url,
  }
}

/** What a rendered manifest pins. */
export interface ScoopManifestInput {
  readonly version: string
  /** The archive's sha256, 64 hex characters. */
  readonly sha256: string
  /**
   * Where the archive is downloaded from, when it is not the GitHub release
   * (a local smoke install). The `autoupdate` block keeps the release URLs.
   */
  readonly url?: string
}

/**
 * Render the Scoop manifest from the template. Pure apart from reading the
 * template file. Throws on a sha256 that is not 64 hex characters, so neither
 * the sentinel nor a truncated digest can reach a bucket.
 */
export const renderScoopManifest = (input: Readonly<ScoopManifestInput>): string => {
  if (!/^[0-9a-f]{64}$/.test(input.sha256)) {
    throw new Error(
      `Scoop manifest v${input.version}: ${JSON.stringify(input.sha256)} is not a 64-character hex sha256`
    )
  }
  const rendered = readFileSync(TEMPLATE_PATH, 'utf-8')
    .replaceAll('{{VERSION}}', input.version)
    .replaceAll('{{SHA256_WINDOWS_X64}}', input.sha256)
  // Never print, write, or commit a manifest pinning an unresolved checksum.
  assertNoUnresolvedChecksums(rendered, `Scoop manifest v${input.version}`)
  if (input.url === undefined) return rendered

  const manifest = JSON.parse(rendered) as {
    readonly architecture: { readonly '64bit': Record<string, unknown> }
  }
  const localised = {
    ...manifest,
    architecture: {
      ...manifest.architecture,
      '64bit': { ...manifest.architecture['64bit'], url: input.url },
    },
  }
  return `${JSON.stringify(localised, undefined, 2)}\n`
}

/** The sha256 of a local file, hex. */
const sha256OfFile = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex')

async function main(): Promise<void> {
  const { version, output, dryRun, archive, url } = parseArgs()

  console.log(`Updating Scoop manifest for v${version}${archive ? ` from ${archive}` : ''}`)

  const windowsX64 = archive ? sha256OfFile(archive) : await fetchChecksum(version, 'windows-x64')

  console.log(`Checksums:`)
  console.log(`  windows-x64: ${windowsX64}`)

  // A sentinel the fetch fell back to fails here, loudly, before any write.
  assertNoUnresolvedChecksums(windowsX64, `Scoop manifest v${version}`)
  const manifest = renderScoopManifest({ version, sha256: windowsX64, url })

  if (dryRun) {
    console.log('\n--- Manifest (dry run) ---')
    console.log(manifest)
    return
  }

  const outputPath = output || join(PROJECT_ROOT, 'scripts', 'build', 'scoop', 'sovrium.json')
  writeFileSync(outputPath, manifest)
  console.log(`\nManifest written to ${outputPath}`)
}

if (import.meta.main) {
  main().catch((error) => {
    printStderr(
      `Error: The Scoop manifest was not updated.\n${
        error instanceof Error ? (error.stack ?? error.message) : String(error)
      }`
    )
    process.exit(1)
  })
}
