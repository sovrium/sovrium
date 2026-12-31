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
  versionFieldOf,
  type AdvisoriesRead,
  type LatestVersionLookup,
  type ReleaseReadFailure,
  type ReleaseStatus,
} from '@/domain/kernel/identity/release-status'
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
 * `--check` and a server's daily check all make them: the newest release, and the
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

/** The only schemes a redirect is followed to. */
const WEB_PROTOCOLS: ReadonlySet<string> = new Set(['https:', 'http:'])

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
 * would forward. Past {@link API_REDIRECT_HOPS} the redirect is the answer, and
 * so is one that leaves the web: the runtime's `fetch` also opens `file:`,
 * `data:` and `s3:` addresses, the last with the environment's own credentials.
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
  if (next === undefined || !WEB_PROTOCOLS.has(next.protocol)) return response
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
    return target === undefined ? undefined : versionFieldOf(versionFromReleaseUrl(target.pathname))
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
  return versionFieldOf(tag)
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

/** How many advisories a page holds: the most GitHub answers at once. */
const ADVISORIES_PAGE_SIZE = 100

/** The most pages read. A list longer than that counts as not read, never as read in part. */
const ADVISORIES_PAGES_MAX = 10

/** The longest page cursor sent back; GitHub's own are under a hundred characters. */
const CURSOR_MAX = 500

/**
 * The page after this one, from a reply's `Link` header: none, or its cursor,
 * undefined when a next page is named and no usable cursor is. ONLY the
 * `after` cursor is read. The address around it is the reply's word, so it is
 * never followed: a reply does not choose which host is asked next.
 */
const nextPageOf = (headers: Headers): { readonly cursor: string | undefined } | undefined => {
  const links = [...(headers.get('link') ?? '').matchAll(/<([^<>]*)>([^<>]*)/g)]
  const next = links.find(([, , parameters]) =>
    /;\s*rel\s*=\s*(?:"(?:[^"]*\s)?next(?:\s[^"]*)?"|next\b)/i.test(parameters ?? '')
  )
  if (next === undefined) return undefined
  const cursor = parseUrl(next[1] ?? '', 'https://link.invalid')?.searchParams.get('after')
  return { cursor: cursor && cursor.length <= CURSOR_MAX ? cursor : undefined }
}

/** The address of one page of the advisories, always on the configured API host. */
const advisoriesPageUrl = (env: Env, cursor: string | undefined): string => {
  const first = `${originFor(resolveReleaseApiHost(env))}/repos/${SOVRIUM_GITHUB_REPO}/security-advisories?state=published&per_page=${ADVISORIES_PAGE_SIZE}`
  return cursor === undefined ? first : `${first}&after=${encodeURIComponent(cursor)}`
}

/** One page of the advisories and every page after it, or the failure of the first that failed. */
const readAdvisoryPages = async (
  env: Env,
  fetchImpl: FetchLike | undefined,
  cursors: readonly string[] = []
): Promise<AdvisoriesRead> => {
  const response = await apiRead(advisoriesPageUrl(env, cursors.at(-1)), env, fetchImpl)
  const limited = rateLimitOf(response.status, response.headers)
  if (limited !== undefined) return { kind: 'rate-limited', reset: limited.reset }
  if (!response.ok) return { kind: 'http', status: response.status }
  const body = await jsonBodyOf(response)
  if (!Array.isArray(body)) return unreadableReply(response)
  const next = nextPageOf(response.headers)
  if (next === undefined) return { kind: 'ok', advisories: body }
  const { cursor } = next
  if (
    cursor === undefined ||
    cursors.includes(cursor) ||
    cursors.length + 1 >= ADVISORIES_PAGES_MAX
  ) {
    logDebug('[UPDATE] The security-advisories list could not be read to its end')
    return unreadableReply(response)
  }
  const rest = await readAdvisoryPages(env, fetchImpl, [...cursors, cursor])
  return rest.kind === 'ok' ? { kind: 'ok', advisories: [...body, ...rest.advisories] } : rest
}

/**
 * Ask for the repository's published security advisories, every page of them:
 * GitHub answers a hundred at most, and an advisory past the first page would
 * otherwise be missed in silence. All or nothing: a page that cannot be read
 * makes the whole read a failure, never a shorter list. The list comes back
 * raw; which of them count against a version is the domain's question.
 * `fetchImpl` replaces the global `fetch`, for a unit test only.
 */
export const fetchPublishedAdvisories = async (
  env: Env = process.env,
  fetchImpl?: FetchLike
): Promise<AdvisoriesRead> => {
  if (isNetworkDisabled(env)) return { kind: 'network' }
  try {
    return await readAdvisoryPages(env, fetchImpl)
  } catch (cause) {
    return networkFailure('The security-advisories read', cause)
  }
}

/** A release status, with what a program is told and the status does not carry. */
export interface ReleaseStatusAnswer {
  readonly status: ReleaseStatus
  /** The version compared with, whatever the status; undefined when none was established. */
  readonly latest: string | undefined
  /** GitHub's list as it was read, or empty when it was not (the status says which). */
  readonly listed: readonly unknown[]
}

/**
 * The release status of `current`, with what it was computed from. Both reads
 * are made side by side; a version `given` to compare with takes the place of
 * the newest-release read, which is then not made on either host. With every
 * network call disabled nothing is asked and the status is unknown.
 */
export const readReleaseStatusAnswer = async (
  current: string,
  env: Env = process.env,
  given?: string
): Promise<ReleaseStatusAnswer> => {
  if (isNetworkDisabled(env)) {
    return { status: networkDisabledStatus(current), latest: given, listed: [] }
  }
  const [latest, advisories] = await Promise.all([
    given === undefined
      ? fetchLatestVersion(env)
      : ({ kind: 'ok', version: given, via: 'given' } as const),
    fetchPublishedAdvisories(env),
  ])
  return {
    status: computeReleaseStatus({ current, latest, advisories }),
    latest: latest.kind === 'ok' ? latest.version : undefined,
    listed: advisories.kind === 'ok' ? advisories.advisories : [],
  }
}

/** The release status of `current`, for a caller that compares with the newest release. */
export const readReleaseStatus = async (
  current: string,
  env: Env = process.env
): Promise<ReleaseStatus> => (await readReleaseStatusAnswer(current, env)).status
