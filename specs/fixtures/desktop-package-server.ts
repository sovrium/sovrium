/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sovriumArgv } from './spawn-sovrium'

/**
 * A package link for the `@desktop-bundle` tier (`LaunchOptions.openBundle`):
 * a placed app with sample data, packed by the engine's own `sovrium bundle`,
 * served over HTTPS on loopback, and handed to the app as the
 * `sovrium://new?bundle=` link a person would open.
 *
 * The shell takes only `https` package links, and the engine fetches them behind
 * its outbound guard, so the served package needs two things of the launch,
 * both given to that launch alone ({@link PackageLink.env}): the test's own
 * certificate authority (`NODE_EXTRA_CA_CERTS`, which the engine's runtime
 * reads), and the loopback opt-out of the outbound guard
 * (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`). The certificate is made for this launch
 * by `openssl`, for `127.0.0.1` only, valid one day, and removed with the
 * package. Nothing of the shell is relaxed: the link is `https`, its host is
 * named, and the engine inspects the package before Welcome's one confirmation.
 */

/** Where the apps `openBundle` names by a bare name live, one folder each. */
export const DESKTOP_PACKAGES_DIR = join(import.meta.dir, 'desktop-packages')

/** A package served for one launch. */
export interface PackageLink {
  /** The `sovrium://new?bundle=<https address>` link the app is launched with. */
  readonly link: string
  /** What the launch's environment adds so the engine can reach the package. */
  readonly env: Readonly<Record<string, string>>
  /** How many times the package was downloaded. */
  readonly downloads: () => number
  /** Stop serving and remove the package and its certificate. Once; a second call does nothing. */
  readonly close: () => void
}

/** The `sovrium://new?bundle=` link to `address`. */
export const packageLinkOf = (address: string): string =>
  `sovrium://new?bundle=${encodeURIComponent(address)}`

/** The placed app `name`'s folder; throws when there is none. */
export const placedPackageDir = (
  name: string,
  packagesDir: string = DESKTOP_PACKAGES_DIR
): string => {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new Error(`openBundle names a placed app by its folder name, got ${name}`)
  }
  const dir = join(packagesDir, name)
  if (!existsSync(join(dir, 'app.yaml'))) throw new Error(`openBundle: no app at ${dir}`)
  return dir
}

/** Run a command to its end; throws with its output when it fails. */
const run = (command: string, args: readonly string[], what: string): void => {
  const result = spawnSync(command, [...args], { encoding: 'utf8', timeout: 120_000 })
  if (result.status !== 0) {
    throw new Error(
      `openBundle: ${what} failed (${result.error?.message ?? `exit ${String(result.status)}`})\n` +
        `${result.stdout ?? ''}${result.stderr ?? ''}`
    )
  }
}

/** Pack the placed app `name` and serve it over HTTPS on loopback, for one launch. */
export function servePackage(name: string): PackageLink {
  const dir = placedPackageDir(name)
  const work = mkdtempSync(join(tmpdir(), 'sovrium-package-'))
  try {
    const archive = join(work, `${name}.tar.gz`)
    const [command, args] = sovriumArgv(['bundle', join(dir, 'app.yaml'), '--output', archive])
    run(command, args, 'sovrium bundle')
    const cert = join(work, 'cert.pem')
    const key = join(work, 'key.pem')
    run(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=127.0.0.1',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-keyout',
        key,
        '-out',
        cert,
      ],
      'the test certificate'
    )
    const body = readFileSync(archive)
    const path = `/${name}.tar.gz`
    let downloads = 0
    let closed = false
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      tls: { cert: readFileSync(cert, 'utf8'), key: readFileSync(key, 'utf8') },
      fetch: (request) => {
        if (new URL(request.url).pathname !== path)
          return new Response('not found', { status: 404 })
        downloads += 1
        return new Response(body, { headers: { 'Content-Type': 'application/gzip' } })
      },
    })
    return {
      link: packageLinkOf(`https://127.0.0.1:${String(server.port)}${path}`),
      env: { NODE_EXTRA_CA_CERTS: cert, SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
      downloads: () => downloads,
      close: () => {
        if (closed) return
        closed = true
        void server.stop(true)
        rmSync(work, { recursive: true, force: true })
      },
    }
  } catch (error) {
    rmSync(work, { recursive: true, force: true })
    throw error
  }
}
