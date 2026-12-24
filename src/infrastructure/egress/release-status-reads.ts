/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  originFor,
  SOVRIUM_GITHUB_REPO,
  versionFromReleaseUrl,
} from '@/domain/kernel/identity/release-signature'
import {
  computeReleaseStatus,
  networkDisabledStatus,
  rateLimitOf,
  type AdvisoriesRead,
  type LatestVersionLookup,
  type ReleaseReadFailure,
  type ReleaseStatus,
} from '@/domain/kernel/identity/release-status'
import { normalizeVersion } from '@/domain/kernel/markdown/release-notes-selection'
import { terminalText } from '@/domain/kernel/sanitize/terminal-text'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import {
  githubTokenFor,
  resolveReleaseApiHost,
  resolveReleaseDownloadHost,
} from '@/domain/models/process-env/release-download'
import { isNetworkDisabled } from '@/domain/models/process-env/update-check'
import { readCapped } from '@/infrastructure/egress/capped-body-read'
import { discardBody, REDIRECT_STATUSES } from '@/infrastructure/egress/follow-redirects'
import { withFetchTimeout, type FetchLike } from '@/infrastructure/egress/with-fetch-timeout'
import { logDebug } from '@/infrastructure/logging/logger'

/**
 * The two reads behind a release status, made the way `sovrium update`, its
 * `--check` and the startup notice all make them: the newest release, and the
 * published security advisories, both on the API host
 * (`SOVRIUM_UPDATE_API_HOST`, else `api.github.com`). A GitHub token from the
 * environment goes with a request to `https://api.github.com` and to no other
 * address: not to a stand-in API host, not across a redirect that leaves it,
 * not to the download host. Nothing else is sent.
 *
 * GitHub allows an address 60 anonymous requests an hour, and a shared office
 * or CI address spends them. So the newest-release read, on a spent quota,
 * reads the version from the redirect of `releases/latest/download/<file>`
 * on the download host instead, which the API quota does not count, and says
 * which road it took so a refusal names its real cause.
 *
 * Every failure is an answer, never a throw: a read that could not be made
 * becomes a {@link ReleaseReadFailure}, its cause logged at debug level.
 *
 * Neither the API host nor the download host is trusted to be well behaved:
 * a body is read within the same deadline as its headers and up to a size cap,
 * a version must read as one, and nothing of a reply reaches a log line.
 */

const LOOKUP_TIMEOUT_MS = 3000

/**
 * A version-less asset every release carries (the desktop updater manifest).
 * Only the redirect it answers is read: its target names the newest tag.
 */
const LATEST_PROBE_ASSET = 'latest.json'

/** One page of advisories: far more than the repository has ever published. */
const ADVISORIES_PER_PAGE = 100

/**
 * The largest body read. A release answer carries its notes and its asset
 * list (tens of kilobytes); a page of 100 advisories with their descriptions
 * stays well under this. A larger body is an unreadable reply, not a wait.
 */
const MAX_BODY_BYTES = 4 * 1024 * 1024

/** The longest content type quoted back in a refusal. */
const CONTENT_TYPE_MAX = 100

type Env = Readonly<Record<string, string | undefined>>

/** How many redirects an API read follows: GitHub answers a renamed repository with one. */
const API_REDIRECT_HOPS = 3

/** The headers of an API request to `url`: the token only when `url` is GitHub's own API. */
const apiHeaders = (url: string, env: Env): Record<string, string> => {
  const token = githubTokenFor(url, env)
  return {
    accept: 'application/vnd.github+json',
    ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
  }
}

/** The `withFetchTimeout` options for an injected `fetch`, or none for the global one. */
const fetchOptions = (fetchImpl: FetchLike | undefined) =>
  fetchImpl === undefined ? {} : { fetchImpl }

/**
 * One API read, its redirects followed by hand so every hop's headers are
 * decided against that hop's own address: a hop that leaves
 * `https://api.github.com` carries no token, whatever the runtime's `fetch`
 * would forward. Past {@link API_REDIRECT_HOPS} the redirect is the answer.
 */
const apiRead = async (
  url: string,
  env: Env,
  fetchImpl: FetchLike | undefined,
  hopsLeft: number = API_REDIRECT_HOPS
): Promise<Response> => {
  const response = await withFetchTimeout(
    url,
    { redirect: 'manual', headers: apiHeaders(url, env) },
    LOOKUP_TIMEOUT_MS,
    fetchOptions(fetchImpl)
  )
  const location = REDIRECT_STATUSES.has(response.status) ? response.headers.get('location') : null
  const next = location === null || hopsLeft === 0 ? undefined : parseUrl(location, url)
  if (next === undefined) return response
  await discardBody(response)
  return apiRead(next.href, env, fetchImpl, hopsLeft - 1)
}

const networkFailure = (read: string, cause: unknown): ReleaseReadFailure => {
  logDebug(`[UPDATE] ${read} could not be made`, {
    cause: cause instanceof Error ? cause.message : String(cause),
  })
  return { kind: 'network' }
}

/**
 * Read the newest version from the redirect of `releases/latest/download/…`
 * on the download host. The redirect is not followed: its target is the answer.
 */
const versionFromLatestDownload = async (
  env: Env,
  fetchImpl: FetchLike | undefined
): Promise<string | undefined> => {
  const url = `${originFor(resolveReleaseDownloadHost(env))}/${SOVRIUM_GITHUB_REPO}/releases/latest/download/${LATEST_PROBE_ASSET}`
  try {
    const response = await withFetchTimeout(
      url,
      { redirect: 'manual' },
      LOOKUP_TIMEOUT_MS,
      fetchOptions(fetchImpl)
    )
    const location = response.headers.get('location')
    if (response.status < 300 || response.status >= 400 || location === null) return undefined
    const target = parseUrl(location, url)
    const version = target === undefined ? undefined : versionFromReleaseUrl(target.pathname)
    return version === undefined ? undefined : normalizeVersion(version)
  } catch (cause) {
    networkFailure('The latest-release download probe', cause)
    return undefined
  }
}

/**
 * The JSON body of a response, or `undefined` when it is not JSON, is larger
 * than {@link MAX_BODY_BYTES}, or does not arrive within the lookup deadline:
 * each of those is an answer ("unreadable"), the last one's cause logged at
 * debug level.
 */
const jsonBodyOf = async (response: Response): Promise<unknown> => {
  const read = await readCapped(response, MAX_BODY_BYTES, LOOKUP_TIMEOUT_MS).catch(
    (cause: unknown) => {
      logDebug('[UPDATE] A release reply body could not be read', {
        cause: cause instanceof Error ? cause.message : String(cause),
      })
      return undefined
    }
  )
  return read === undefined || read.truncated
    ? undefined
    : parseJsonText(new TextDecoder().decode(read.body))
}

/**
 * The release version an API answer carries (`v1.2.3` reads `1.2.3`), read in
 * its own guard: a body that is not JSON, JSON with no `tag_name`, or a tag
 * that is no version is an unreadable reply, never a network failure — a
 * proxy answering in GitHub's place is not the absence of a network.
 */
export const releaseVersionOf = async (response: Response): Promise<string | undefined> => {
  const body = await jsonBodyOf(response)
  const tag =
    typeof body === 'object' && body !== null
      ? (body as { tag_name?: unknown }).tag_name
      : undefined
  return typeof tag === 'string' ? normalizeVersion(tag) : undefined
}

const unreadableReply = (response: Response): ReleaseReadFailure => ({
  kind: 'unreadable',
  status: response.status,
  contentType: terminalText(response.headers.get('content-type') ?? 'none', CONTENT_TYPE_MAX),
})

/**
 * Ask the releases API, then — on a spent quota — the latest-release download
 * road. `fetchImpl` replaces the global `fetch`, for a unit test only.
 */
export const fetchLatestVersion = async (
  env: Env = process.env,
  fetchImpl?: FetchLike
): Promise<LatestVersionLookup> => {
  if (isNetworkDisabled(env)) return { kind: 'network' }
  try {
    const response = await apiRead(
      `${originFor(resolveReleaseApiHost(env))}/repos/${SOVRIUM_GITHUB_REPO}/releases/latest`,
      env,
      fetchImpl
    )
    const limited = rateLimitOf(response.status, response.headers)
    if (limited !== undefined) {
      const version = await versionFromLatestDownload(env, fetchImpl)
      return version === undefined
        ? { kind: 'rate-limited', reset: limited.reset }
        : { kind: 'ok', version, via: 'download' }
    }
    if (!response.ok) return { kind: 'http', status: response.status }
    const version = await releaseVersionOf(response)
    return version === undefined ? unreadableReply(response) : { kind: 'ok', version, via: 'api' }
  } catch (cause) {
    return networkFailure('The latest-release read', cause)
  }
}

/**
 * Ask for the repository's published security advisories. The list comes back
 * raw; which of them count against a version is the domain's question.
 * `fetchImpl` replaces the global `fetch`, for a unit test only.
 */
export const fetchPublishedAdvisories = async (
  env: Env = process.env,
  fetchImpl?: FetchLike
): Promise<AdvisoriesRead> => {
  if (isNetworkDisabled(env)) return { kind: 'network' }
  try {
    const response = await apiRead(
      `${originFor(resolveReleaseApiHost(env))}/repos/${SOVRIUM_GITHUB_REPO}/security-advisories?state=published&per_page=${ADVISORIES_PER_PAGE}`,
      env,
      fetchImpl
    )
    const limited = rateLimitOf(response.status, response.headers)
    if (limited !== undefined) return { kind: 'rate-limited', reset: limited.reset }
    if (!response.ok) return { kind: 'http', status: response.status }
    const body = await jsonBodyOf(response)
    return Array.isArray(body) ? { kind: 'ok', advisories: body } : unreadableReply(response)
  } catch (cause) {
    return networkFailure('The security-advisories read', cause)
  }
}

/**
 * The release status of `current`: both reads, side by side. With every
 * network call disabled nothing is asked and the status is unknown.
 */
export const readReleaseStatus = async (
  current: string,
  env: Env = process.env
): Promise<ReleaseStatus> => {
  if (isNetworkDisabled(env)) return networkDisabledStatus(current)
  const [latest, advisories] = await Promise.all([
    fetchLatestVersion(env),
    fetchPublishedAdvisories(env),
  ])
  return computeReleaseStatus({ current, latest, advisories })
}
