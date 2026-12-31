/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type APIRequestContext } from '@playwright/test'
import type { AddressInfo } from 'node:net'

/**
 * A stand-in for GitHub's release host, for every spec that reads the release
 * status: `sovrium update`, its `--check`, the startup notice, the console and
 * the weekly summary. It records each request, so a spec can count what was
 * asked as well as read what was answered.
 *
 * The last check is kept under the user's home (`~/.sovrium/last-update-check`),
 * so a boot that checks is given its own `HOME` ({@link freshHome}): a fresh one
 * for a first start, the same one again for a restart within the day.
 */

/** A release far ahead of any real one, so the update always has something to do. */
export const FAKE_VERSION = '999.0.0'
export const FAKE_BINARY = '#!/bin/sh\necho "sovrium fake 999.0.0"\n'
export const ORIGINAL_BINARY = '#!/bin/sh\necho "the installed binary"\n'

/** When the stand-in API's spent quota resets: 2030-01-01 14:07 UTC. */
export const RATE_LIMIT_RESET_EPOCH_SECONDS = Date.UTC(2030, 0, 1, 14, 7) / 1000

/** The version the CLI under test reports: package.json, as CLI-COMMANDS-UPDATE-002 reads it. */
export const CURRENT_VERSION = (
  JSON.parse(readFileSync('package.json', 'utf-8')) as { version: string }
).version

/** The two reads of the release status, on the API host. */
export const LATEST_RELEASE_PATH = '/repos/sovrium/sovrium/releases/latest'
export const ADVISORIES_PATH = '/repos/sovrium/sovrium/security-advisories'

/**
 * One repository security advisory, in the shape `GET
 * /repos/sovrium/sovrium/security-advisories` answers without a token: the vulnerable
 * range and the patched version of the `sovrium` package, `patched_versions: null` when
 * no release fixes it yet.
 */
export interface FakeAdvisory {
  readonly ghsa_id: string
  readonly cve_id: null
  readonly html_url: string
  readonly summary: string
  readonly severity: 'low' | 'medium' | 'moderate' | 'high' | 'critical'
  readonly state: 'published' | 'withdrawn' | 'draft' | 'closed'
  readonly published_at: string
  readonly withdrawn_at: string | null
  readonly vulnerabilities: ReadonlyArray<{
    readonly package: { readonly ecosystem: string; readonly name: string }
    readonly vulnerable_version_range: string | null
    readonly patched_versions: string | null
    readonly vulnerable_functions: readonly string[]
  }>
}

export const advisory = (fields: {
  readonly id: string
  readonly severity: FakeAdvisory['severity']
  readonly summary: string
  /** `null`: the advisory was published without saying which versions it covers. */
  readonly range: string | null
  readonly patched: string | null
  readonly state?: FakeAdvisory['state']
}): FakeAdvisory => ({
  ghsa_id: fields.id,
  cve_id: null,
  html_url: `https://github.com/sovrium/sovrium/security/advisories/${fields.id}`,
  summary: fields.summary,
  severity: fields.severity,
  state: fields.state ?? 'published',
  published_at: '2026-12-07T09:30:00Z',
  withdrawn_at: fields.state === 'withdrawn' ? '2026-12-07T16:00:00Z' : null,
  vulnerabilities: [
    {
      package: { ecosystem: 'npm', name: 'sovrium' },
      vulnerable_version_range: fields.range,
      patched_versions: fields.patched,
      vulnerable_functions: [],
    },
  ],
})

/** Published, covering the running version, fixed in the newer release. */
export const SESSION_ADVISORY = advisory({
  id: 'GHSA-r7q2-4m8x-9vfc',
  severity: 'high',
  summary: 'Session cookie accepted after sign-out',
  range: `>= 0.23.0, <= ${CURRENT_VERSION}`,
  patched: FAKE_VERSION,
})

/** Published, but for versions long before the running one. */
export const OLD_WEBHOOK_ADVISORY = advisory({
  id: 'GHSA-6wq9-c3jp-x8hv',
  severity: 'moderate',
  summary: 'Webhook signature compared in variable time',
  range: '<= 0.22.4',
  patched: '0.23.0',
})

/** Covers the running version, but was withdrawn: never raises the security level. */
export const WITHDRAWN_EXPORT_ADVISORY = advisory({
  id: 'GHSA-p4v8-g2mf-qh7w',
  severity: 'critical',
  summary: 'Record export reachable without a session',
  range: `<= ${CURRENT_VERSION}`,
  patched: FAKE_VERSION,
  state: 'withdrawn',
})

/** Published, covering the running version, and no release fixes it yet. */
export const UNFIXED_UPLOAD_ADVISORY = advisory({
  id: 'GHSA-m3x7-w9rq-c2jh',
  severity: 'high',
  summary: 'Uploaded SVG served with an executable content type',
  range: '>= 0.23.0',
  patched: null,
})

/** GitHub's answer once an address has spent its anonymous quota. */
export const RATE_LIMITED_REPLY = {
  status: 403,
  headers: {
    'content-type': 'application/json',
    'x-ratelimit-limit': '60',
    'x-ratelimit-remaining': '0',
    'x-ratelimit-reset': String(RATE_LIMIT_RESET_EPOCH_SECONDS),
  },
  body: JSON.stringify({ message: 'API rate limit exceeded for 127.0.0.1.' }),
} as const

/** The platform suffix `sovrium update` downloads for, mirroring `downloadAndReplace`. */
export const releaseTarget = (): string =>
  `${process.platform === 'darwin' ? 'darwin' : 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`

/**
 * A loopback stand-in for GitHub: the latest-release API and one release's assets.
 * `withChecksum: false` serves the archive but 404s its `.sha256`, the case a
 * self-replace must refuse. `signWith` writes the archive's detached signature,
 * `<archive>.sig`, the way the release workflow does — the base64 of an Ed25519
 * signature over the archive's exact bytes; without it the `.sig` is a 404.
 *
 * `rateLimited` makes the latest-release API answer the way GitHub does once an
 * address has spent its anonymous quota: the status given, `x-ratelimit-remaining:
 * 0`, and the epoch second the quota resets at in `x-ratelimit-reset`.
 * `latestDownload` serves GitHub's non-API road to the newest release:
 * `/releases/latest/download/<file>` answers a redirect to the same file under
 * the newest release's tag. Every request is recorded with its `authorization`
 * header, so a spec can check where a token was sent and where it was not.
 * `apiReply` makes the latest-release API answer `200` with that content type
 * and body instead of the release — a captive portal's or a proxy's page, or a
 * JSON body that is not a release.
 *
 * `latestVersion` is the tag the latest-release API names (default
 * {@link FAKE_VERSION}; pass {@link CURRENT_VERSION} for an install that is
 * already on the newest release). The security-advisories API
 * (`/repos/sovrium/sovrium/security-advisories`, any query) answers
 * `advisories` — default none — in GitHub's shape, or `advisoriesReply` as given
 * when a spec needs that read to fail (a spent quota, a proxy's page).
 */
export const startReleaseServer = async (options: {
  readonly withChecksum: boolean
  readonly signWith?: (archive: Uint8Array) => string
  readonly rateLimited?: { readonly status: 403 | 429; readonly resetEpochSeconds: number }
  readonly latestDownload?: boolean
  readonly apiReply?: { readonly contentType: string; readonly body: string }
  readonly latestVersion?: string
  readonly advisories?: ReadonlyArray<FakeAdvisory>
  readonly advisoriesReply?: {
    readonly status: number
    readonly headers: Readonly<Record<string, string>>
    readonly body: string
  }
}): Promise<{
  readonly host: string
  readonly workdir: string
  readonly installPath: string
  readonly requests: ReadonlyArray<{ readonly path: string; readonly authorization?: string }>
  readonly close: () => Promise<void>
}> => {
  const workdir = await mkdtemp(join(tmpdir(), 'sovrium-update-spec-'))
  const archive = `sovrium-${FAKE_VERSION}-${releaseTarget()}.tar.gz`
  await writeFile(join(workdir, 'sovrium'), FAKE_BINARY, { mode: 0o755 })
  execFileSync('tar', ['czf', archive, 'sovrium'], { cwd: workdir })
  const archiveBytes = await readFile(join(workdir, archive))
  const signature =
    options.signWith === undefined ? undefined : `${options.signWith(archiveBytes)}\n`
  const sha256 = execFileSync(
    process.platform === 'darwin' ? 'shasum' : 'sha256sum',
    process.platform === 'darwin' ? ['-a', '256', archive] : [archive],
    { cwd: workdir }
  ).toString()

  const installPath = join(workdir, 'installed-sovrium')
  await writeFile(installPath, ORIGINAL_BINARY, { mode: 0o755 })

  const assetBase = `/sovrium/sovrium/releases/download/v${FAKE_VERSION}/`
  const latestDownloadBase = '/sovrium/sovrium/releases/latest/download/'
  const requests: Array<{ readonly path: string; readonly authorization?: string }> = []
  const server = createServer((request, response) => {
    const path = request.url ?? ''
    requests.push({ path, authorization: request.headers.authorization })
    if (path === '/repos/sovrium/sovrium/releases/latest' && options.rateLimited !== undefined) {
      response.writeHead(options.rateLimited.status, {
        'content-type': 'application/json',
        'x-ratelimit-limit': '60',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(options.rateLimited.resetEpochSeconds),
      })
      response.end(
        JSON.stringify({
          message: 'API rate limit exceeded for 127.0.0.1.',
          documentation_url: 'https://docs.github.com/rest/overview/rate-limits-for-the-rest-api',
        })
      )
    } else if (path === '/repos/sovrium/sovrium/releases/latest' && options.apiReply) {
      response.writeHead(200, { 'content-type': options.apiReply.contentType })
      response.end(options.apiReply.body)
    } else if (path === '/repos/sovrium/sovrium/releases/latest') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ tag_name: `v${options.latestVersion ?? FAKE_VERSION}` }))
    } else if (path.startsWith(ADVISORIES_PATH) && options.advisoriesReply !== undefined) {
      response.writeHead(options.advisoriesReply.status, options.advisoriesReply.headers)
      response.end(options.advisoriesReply.body)
    } else if (path.startsWith(ADVISORIES_PATH)) {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(options.advisories ?? []))
    } else if (options.latestDownload === true && path.startsWith(latestDownloadBase)) {
      response.writeHead(302, {
        location: `${assetBase}${path.slice(latestDownloadBase.length)}`,
      })
      response.end()
    } else if (path === `${assetBase}${archive}`) {
      response.writeHead(200, { 'content-length': String(archiveBytes.length) })
      response.end(archiveBytes)
    } else if (
      options.withChecksum &&
      path === `${assetBase}${archive.replace('.tar.gz', '.sha256')}`
    ) {
      response.writeHead(200)
      response.end(sha256)
    } else if (signature !== undefined && path === `${assetBase}${archive}.sig`) {
      response.writeHead(200)
      response.end(signature)
    } else {
      response.writeHead(404)
      response.end('not found')
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    host: `127.0.0.1:${port}`,
    workdir,
    installPath,
    requests,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(workdir, { recursive: true, force: true })
    },
  }
}

/** The environment that points a binary-install `sovrium update` at the stand-in. */
export const releaseEnv = (release: { readonly host: string; readonly installPath: string }) => ({
  // No GitHub token from the shell running the suite: a spec that wants one sets it.
  GITHUB_TOKEN: '',
  GH_TOKEN: '',
  SOVRIUM_INSTALL_METHOD: 'binary',
  SOVRIUM_UPDATE_API_HOST: release.host,
  SOVRIUM_UPDATE_DOWNLOAD_HOST: release.host,
  SOVRIUM_UPDATE_INSTALL_PATH: release.installPath,
})

/**
 * The environment for a release-status check against the stand-in: a binary
 * install with the automatic check forced on. `on` is needed twice over: the
 * harness turns the check off for every other process it starts, and a spec
 * runs a development build, which skips the automatic check unless told `on`.
 * An explicit `sovrium update --check` runs whatever the switch says.
 */
export const checkEnv = (release: { readonly host: string; readonly installPath: string }) => ({
  ...releaseEnv(release),
  SOVRIUM_UPDATE_CHECK: 'on',
})

export type Recorded = ReadonlyArray<{ readonly path: string; readonly authorization?: string }>

/** The requests of the release status: the latest release and the advisories. */
export const statusReads = (requests: Recorded) =>
  requests.filter((r) => r.path === LATEST_RELEASE_PATH || r.path.startsWith(ADVISORIES_PATH))

/** A fresh home directory: a first start, with no check made in the last 24 hours. */
export const freshHome = () => mkdtemp(join(tmpdir(), 'sovrium-update-home-'))

/** Every instant inside `value` (epoch milliseconds), moved `ms` into the past. */
const movedBack = (value: unknown, ms: number): unknown => {
  // Past 2001 in milliseconds; an epoch SECOND, such as a quota reset, stays below.
  if (typeof value === 'number') return value > 1e12 ? value - ms : value
  if (Array.isArray(value)) return value.map((item) => movedBack(item, ms))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, movedBack(item, ms)]))
}

/**
 * Let `hours` pass for the check kept in `home`: every instant the file holds
 * moves back, and nothing else in it changes. The next server started on that
 * home then finds a check that old. Age it after a check has answered, before
 * the restart.
 */
export const ageKeptCheck = async (home: string, hours: number): Promise<void> => {
  const file = join(home, '.sovrium', 'last-update-check')
  const kept: unknown = JSON.parse(await readFile(file, 'utf-8'))
  await writeFile(file, JSON.stringify(movedBack(kept, hours * 60 * 60 * 1000)))
}

/**
 * The environment of a SERVER that checks for releases against the stand-in,
 * as a console spec boots one: a binary install, the switch on (the harness
 * turns it off for every other server), and a home of its own. Spread the
 * boot's own overrides after it.
 */
export const checkingServerEnv = (release: { readonly host: string }, home: string) => ({
  HOME: home,
  GITHUB_TOKEN: '',
  GH_TOKEN: '',
  SOVRIUM_INSTALL_METHOD: 'binary',
  SOVRIUM_UPDATE_API_HOST: release.host,
  SOVRIUM_UPDATE_DOWNLOAD_HOST: release.host,
  SOVRIUM_UPDATE_CHECK: 'on',
  SOVRIUM_DISABLE_NETWORK: '',
})

type ReleaseLevel = 'up-to-date' | 'update-available' | 'security-update' | 'unknown'

/** The instance read's raw body, asked as the admin on `request`: a typed decode would strip an unknown key. */
const readInstance = async (
  request: APIRequestContext
): Promise<Readonly<Record<string, unknown>>> => {
  const response = await request.get('/api/admin/instance')
  expect(response.status(), 'the instance read answered the admin').toBe(200)
  return (await response.json()) as Readonly<Record<string, unknown>>
}

/**
 * Wait until the instance read reports the release status as `level`, and
 * return its raw body: the check runs in the background after the boot.
 */
export const expectInstanceReleaseStatus = async (
  request: APIRequestContext,
  level: ReleaseLevel
): Promise<Readonly<Record<string, unknown>>> => {
  await expect
    .poll(async () => (await readInstance(request))['releaseStatus'], {
      message: `the instance read reports the release status as ${level}`,
      timeout: 15_000,
    })
    .toBe(level)
  return readInstance(request)
}

/**
 * Wait until a check made after `since` has failed and the instance read still
 * reports `level`, found by an earlier one, and return its raw body. The two
 * are read together: a server restarted on a kept result reports `level`
 * before its own check has been made.
 */
export const expectReleaseStatusKept = async (
  request: APIRequestContext,
  level: ReleaseLevel,
  since: number
): Promise<Readonly<Record<string, unknown>>> => {
  await expect
    .poll(
      async () => {
        const facts = await readInstance(request)
        return {
          releaseStatus: facts['releaseStatus'],
          laterCheckFailed: Date.parse(String(facts['releaseCheckFailedAt'])) >= since,
        }
      },
      { message: `the last check failed and ${level} still stands`, timeout: 15_000 }
    )
    .toEqual({ releaseStatus: level, laterCheckFailed: true })
  return readInstance(request)
}
