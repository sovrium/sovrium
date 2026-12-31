/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SigningKey } from './host-actions'

/**
 * Test doubles for the engine store of `instance/engineInstall`,
 * `instance/apply` (`engine`) and `instance/enginePrune`.
 *
 * {@link startReleaseServer} is a loopback stand-in for the GitHub release a
 * Sovrium binary is downloaded from, serving the three assets the release
 * workflow publishes for each target — `sovrium-<v>-<target>.tar.gz`, its
 * `.sha256` (`<hex>  <file>`, as `sha256sum` prints it) and its `.tar.gz.sig`
 * (the base64 of a detached Ed25519 signature over the archive's exact bytes).
 * The server under test reaches it through `SOVRIUM_UPDATE_DOWNLOAD_HOST`, and
 * trusts the spec's own release key through `SOVRIUM_UPDATE_SIGNING_KEYS`,
 * which the engine honours for a loopback host only.
 *
 * The binary inside each archive is a shell script answering `--version` with
 * the version it was built to report, so the version check runs a real
 * process without a real 100 MB engine.
 */

/** The target suffix of a release asset for this machine, as `sovrium update` computes it. */
export const releaseTarget = (): string =>
  `${process.platform === 'darwin' ? 'darwin' : 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`

/** `sovrium-<version>-<target>.tar.gz` */
export const releaseArchiveName = (version: string): string =>
  `sovrium-${version}-${releaseTarget()}.tar.gz`

/** A stand-in engine binary: prints `reports` for `--version`, as `sovrium --version` prints its own. */
export const fakeEngineScript = (reports: string): string =>
  [
    '#!/bin/sh',
    `if [ "$1" = "--version" ]; then echo "${reports}"; exit 0; fi`,
    `echo "stand-in Sovrium engine ${reports}"`,
    '',
  ].join('\n')

/** One release the stand-in serves. */
export interface FakeEngineRelease {
  readonly version: string
  /** What the binary inside answers to `--version`. Default: `version`. */
  readonly reportsVersion?: string
  /** The key whose signature is published as `.tar.gz.sig`. */
  readonly signWith: SigningKey
  /** Publish a `.sha256` of other bytes than the archive's. */
  readonly wrongChecksum?: boolean
}

export interface ReleaseServer {
  /** `127.0.0.1:<port>`, for `SOVRIUM_UPDATE_DOWNLOAD_HOST`. */
  readonly host: string
  /** Every path requested so far, in order. */
  readonly requests: () => readonly string[]
  /** How many times the archive of `version` was downloaded. */
  readonly archiveDownloads: (version: string) => number
  readonly close: () => Promise<void>
}

const sha256Hex = (bytes: Uint8Array): string => {
  const hasher = new Bun.CryptoHasher('sha256')
  hasher.update(bytes)
  return hasher.digest('hex')
}

/**
 * Serve `releases` as GitHub serves a release's assets. `archiveDelayMs` holds
 * every archive response that long, so two concurrent installs overlap.
 */
export async function startReleaseServer(options: {
  readonly releases: readonly FakeEngineRelease[]
  readonly archiveDelayMs?: number
}): Promise<ReleaseServer> {
  const assets = new Map<string, Uint8Array | string>()
  for (const release of options.releases) {
    const archiveName = releaseArchiveName(release.version)
    const archive = await new Bun.Archive(
      { sovrium: fakeEngineScript(release.reportsVersion ?? release.version) },
      { compress: 'gzip' }
    ).bytes()
    const base = `/sovrium/sovrium/releases/download/v${release.version}/`
    const checksumOf = release.wrongChecksum === true ? new TextEncoder().encode('other') : archive
    assets.set(`${base}${archiveName}`, archive)
    assets.set(
      `${base}${archiveName.replace(/\.tar\.gz$/, '.sha256')}`,
      `${sha256Hex(checksumOf)}  ${archiveName}\n`
    )
    assets.set(`${base}${archiveName}.sig`, `${release.signWith.sign(archive)}\n`)
  }
  const requested: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      const path = new URL(request.url).pathname
      requested.push(path)
      const asset = assets.get(path)
      if (asset === undefined) return new Response('not found', { status: 404 })
      if (path.endsWith('.tar.gz') && options.archiveDelayMs !== undefined) {
        await Bun.sleep(options.archiveDelayMs)
      }
      return new Response(typeof asset === 'string' ? asset : Buffer.from(asset))
    },
  })
  return {
    host: `127.0.0.1:${String(server.port)}`,
    requests: () => [...requested],
    archiveDownloads: (version) =>
      requested.filter((path) => path.endsWith(`/${releaseArchiveName(version)}`)).length,
    close: () => server.stop(true),
  }
}

/** `<engines>/<version>/sovrium` */
export const engineBinaryPath = (enginesDir: string, version: string): string =>
  join(enginesDir, version, 'sovrium')

/**
 * Put `version` in the engine store as `engineInstall` leaves it — a
 * stand-in binary reporting that version, mode 0555, in a 0755 directory —
 * without downloading anything. Returns the binary's path.
 */
export async function seedEngine(enginesDir: string, version: string): Promise<string> {
  const binary = engineBinaryPath(enginesDir, version)
  await mkdir(join(enginesDir, version), { recursive: true, mode: 0o755 })
  await writeFile(binary, fakeEngineScript(version))
  await chmod(binary, 0o555)
  return binary
}

/** The store's entries, sorted; `[]` when the store does not exist. */
export async function storeEntries(enginesDir: string): Promise<readonly string[]> {
  const entries = await readdir(enginesDir).catch(() => [] as string[])
  return [...entries].sort()
}

/** One release of a laid-out instance: its revision, and the engine binary its `.engine` links. */
export interface LinkedRelease {
  readonly revision: string
  readonly engine: string
}

/**
 * Lay an instance out as `instance/apply` leaves it once engines are linked:
 * `rev-<revision>/` for each release with `.engine` linking its engine
 * binary, `current` pointing at the current one, and `status.json` recording
 * the previous revision. For the specs of the steps that READ the links.
 */
export async function layOutLinkedInstance(
  instancesDir: string,
  instance: {
    readonly slug: string
    readonly current: LinkedRelease
    readonly previous?: LinkedRelease
  }
): Promise<void> {
  const appDir = join(instancesDir, instance.slug)
  const releases = [
    instance.current,
    ...(instance.previous === undefined ? [] : [instance.previous]),
  ]
  for (const release of releases) {
    const releaseDir = join(appDir, `rev-${release.revision}`)
    await mkdir(join(releaseDir, 'project'), { recursive: true })
    await writeFile(
      join(releaseDir, 'project', 'app.json'),
      JSON.stringify({ name: instance.slug })
    )
    await symlink(release.engine, join(releaseDir, '.engine'))
  }
  await symlink(`rev-${instance.current.revision}`, join(appDir, 'current'))
  await writeFile(
    join(appDir, 'status.json'),
    JSON.stringify({
      revision: instance.current.revision,
      ...(instance.previous === undefined ? {} : { previousRevision: instance.previous.revision }),
      appliedAt: '2026-10-10T08:00:00.000Z',
      port: 5201,
    })
  )
}

/** The version the engine under test reports for itself: the repository's own. */
export async function runningEngineVersion(): Promise<string> {
  const manifest = JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8')) as {
    readonly version: string
  }
  return manifest.version
}

/** Run an installed engine binary with `--version`, as the host would. */
export function engineReportedVersion(binary: string): string {
  const result = Bun.spawnSync([binary, '--version'])
  return result.stdout.toString().trim()
}
