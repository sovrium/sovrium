/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { compareVersions, normalizeVersion } from '../markdown/release-notes-selection'
import { terminalText } from '../sanitize/terminal-text'
import { SOVRIUM_GITHUB_REPO } from './release-signature'
import { rangeCoversVersion } from './version-range'

/**
 * The release status of a running Sovrium: one of four levels, computed from
 * two reads of the GitHub API host — the newest release, and the published
 * security advisories of the `sovrium` package.
 *
 * - `up-to-date`: the running version is the newest release, and no published
 *   advisory covers it;
 * - `update-available`: a newer release exists, and no published advisory
 *   covers the running version (or the advisories could not be read, which
 *   the status carries so it is said);
 * - `security-update`: a published advisory covers the running version;
 * - `unknown`: the check could not establish the status.
 *
 * A failed or partial read never yields `up-to-date`: when the newest release
 * already runs and the advisories could not be read, whether it is affected is
 * exactly what is unknown. Pure: the reads are the caller's, the wording too.
 *
 * Every text an advisory carries came from the network (or from the kept
 * check file, which holds what the network said) and is printed to an
 * operator's terminal, so it is made printable here, once, through
 * {@link terminalText}: no escape sequence or line break of a reply ever
 * reaches stdout, stderr or the stored file.
 */

/** Why a read of the API host gave no answer. */
export type ReleaseReadFailure =
  /** The API quota is spent; `reset` is the epoch second it refills, when GitHub said. */
  | { readonly kind: 'rate-limited'; readonly reset: number | undefined }
  | { readonly kind: 'http'; readonly status: number }
  /** An answer came, but its body is not what was asked (a captive portal's page, JSON of another shape). */
  | { readonly kind: 'unreadable'; readonly status: number; readonly contentType: string }
  | { readonly kind: 'network' }

/** What asking for the newest release came to. */
export type LatestVersionLookup =
  | { readonly kind: 'ok'; readonly version: string; readonly via: 'api' | 'download' }
  | ReleaseReadFailure

/** What asking for the advisories came to: the raw list, judged by {@link advisoriesCovering}. */
export type AdvisoriesRead =
  { readonly kind: 'ok'; readonly advisories: readonly unknown[] } | ReleaseReadFailure

/** The part of `Headers` {@link rateLimitOf} reads. */
interface HeaderReader {
  readonly get: (name: string) => string | null
}

/**
 * Whether an API answer is GitHub's spent-quota refusal, and when it ends.
 * GitHub answers `429`, or `403` with `x-ratelimit-remaining: 0`; any other
 * `403` is a different refusal and is not reported as a rate limit.
 */
export const rateLimitOf = (
  status: number,
  headers: HeaderReader
): { readonly reset: number | undefined } | undefined => {
  const spent = status === 429 || (status === 403 && headers.get('x-ratelimit-remaining') === '0')
  if (!spent) return undefined
  const reset = Number(headers.get('x-ratelimit-reset'))
  return { reset: Number.isFinite(reset) && reset > 0 ? reset : undefined }
}

/** One published advisory that covers the running version. */
export interface ReleaseAdvisory {
  readonly id: string
  readonly severity: string
  readonly summary: string
  readonly url: string
  /** The first release that fixes it; undefined when no release does yet. */
  readonly fixedIn: string | undefined
}

type Fields = Readonly<Record<string, unknown>>

const fieldsOf = (value: unknown): Fields | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : undefined

/** The longest advisory summary printed; GitHub's own limit is 1024 characters. */
const SUMMARY_MAX = 300

/** The longest identifier, severity or address printed. */
const FIELD_MAX = 200

/** A non-empty string value, trimmed and made printable, or undefined. */
const textOf = (value: unknown, maxLength = FIELD_MAX): string | undefined =>
  typeof value === 'string' && value.trim().length > 0
    ? terminalText(value.trim(), maxLength)
    : undefined

/** An advisory page address: an `https:` URL with nothing a terminal would act on. */
const advisoryUrlOf = (value: unknown): string | undefined => {
  const url = textOf(value)
  return url !== undefined && /^https:\/\/[^\s\\]+$/.test(url) ? url : undefined
}

/** The address GitHub gives an advisory of the repository, from its identifier. */
const advisoryPageOf = (id: string): string =>
  `https://github.com/${SOVRIUM_GITHUB_REPO}/security/advisories/${encodeURIComponent(id)}`

/** The version a `patched_versions` value names (`0.49.0`, `>= 0.49.0`), or undefined. */
const patchedVersionOf = (value: unknown): string | undefined => {
  const token = /\d+\.\d+\.\d+[^\s,]*/.exec(textOf(value) ?? '')?.[0]
  return token === undefined ? undefined : normalizeVersion(token)
}

/** The entry of `vulnerabilities[]` naming the `sovrium` package whose range covers `version`. */
const coveringVulnerability = (vulnerabilities: unknown, version: string): Fields | undefined =>
  (Array.isArray(vulnerabilities) ? vulnerabilities : [])
    .map(fieldsOf)
    .find(
      (entry) =>
        entry !== undefined &&
        fieldsOf(entry['package'])?.['name'] === 'sovrium' &&
        typeof entry['vulnerable_version_range'] === 'string' &&
        rangeCoversVersion(entry['vulnerable_version_range'], version)
    )

const coveringAdvisory = (raw: unknown, version: string): ReleaseAdvisory | undefined => {
  const advisory = fieldsOf(raw)
  const id = textOf(advisory?.['ghsa_id'])
  if (advisory === undefined || id === undefined || advisory['state'] !== 'published') {
    return undefined
  }
  const vulnerability = coveringVulnerability(advisory['vulnerabilities'], version)
  if (vulnerability === undefined) return undefined
  return {
    id,
    severity: textOf(advisory['severity']) ?? 'unknown severity',
    summary: textOf(advisory['summary'], SUMMARY_MAX) ?? 'No summary',
    url: advisoryUrlOf(advisory['html_url']) ?? advisoryPageOf(id),
    fixedIn: patchedVersionOf(vulnerability['patched_versions']),
  }
}

/**
 * The advisories of a GitHub `security-advisories` list that count against
 * `version`: `published` ones only (a draft, triage, closed or withdrawn
 * advisory never does), whose vulnerable range for the `sovrium` package
 * covers it. An entry of another shape is left out.
 */
export const advisoriesCovering = (
  advisories: readonly unknown[],
  version: string
): readonly ReleaseAdvisory[] =>
  advisories
    .map((advisory) => coveringAdvisory(advisory, version))
    .filter((advisory): advisory is ReleaseAdvisory => advisory !== undefined)

/** Why a status is unknown. */
export type UnknownCause =
  | { readonly kind: 'network-disabled' }
  | { readonly kind: 'latest-unread'; readonly failure: ReleaseReadFailure }
  /** The newest release already runs, and whether it is affected could not be read. */
  | { readonly kind: 'advisories-unread'; readonly failure: ReleaseReadFailure }

/** The release status of the running version. */
export type ReleaseStatus =
  | { readonly level: 'up-to-date'; readonly current: string; readonly latest: string }
  | {
      readonly level: 'update-available'
      readonly current: string
      readonly latest: string
      /** Set when the advisories could not be read: said, never read as "none". */
      readonly advisoriesUnread?: ReleaseReadFailure
    }
  | {
      readonly level: 'security-update'
      readonly current: string
      readonly latest: string
      readonly advisories: readonly ReleaseAdvisory[]
    }
  | {
      readonly level: 'unknown'
      readonly current: string
      readonly cause: UnknownCause
    }

/** The status of a check that was not allowed to reach the network at all. */
export const networkDisabledStatus = (current: string): ReleaseStatus => ({
  level: 'unknown',
  current,
  cause: { kind: 'network-disabled' },
})

/** The release status of `current`, from what the two reads came to. */
export const computeReleaseStatus = (input: {
  readonly current: string
  readonly latest: LatestVersionLookup
  readonly advisories: AdvisoriesRead
}): ReleaseStatus => {
  const { current, latest, advisories } = input
  if (latest.kind !== 'ok') {
    return { level: 'unknown', current, cause: { kind: 'latest-unread', failure: latest } }
  }
  const newer = compareVersions(latest.version, current.replace(/\+.*$/, '')) > 0
  if (advisories.kind !== 'ok') {
    return newer
      ? { level: 'update-available', current, latest: latest.version, advisoriesUnread: advisories }
      : { level: 'unknown', current, cause: { kind: 'advisories-unread', failure: advisories } }
  }
  const covering = advisoriesCovering(advisories.advisories, current)
  if (covering.length > 0) {
    return { level: 'security-update', current, latest: latest.version, advisories: covering }
  }
  return newer
    ? { level: 'update-available', current, latest: latest.version }
    : { level: 'up-to-date', current, latest: latest.version }
}

/**
 * The exit code of `sovrium update --check`, in the convention monitoring
 * probes read: `0` up to date, `1` update available, `2` security update,
 * `3` unknown.
 */
export const releaseStatusExitCode = (status: ReleaseStatus): 0 | 1 | 2 | 3 => {
  if (status.level === 'up-to-date') return 0
  if (status.level === 'update-available') return 1
  if (status.level === 'security-update') return 2
  return 3
}

/**
 * Whether upgrading helps: a newer release exists and either no advisory is
 * listed or one of them is fixed in a release. When every advisory covering
 * the running version is unfixed, the advisory pages are where to look.
 */
export const upgradeHelps = (status: ReleaseStatus): boolean => {
  if (status.level === 'update-available') return true
  if (status.level !== 'security-update') return false
  const newer = compareVersions(status.latest, status.current.replace(/\+.*$/, '')) > 0
  return newer && status.advisories.some((advisory) => advisory.fixedIn !== undefined)
}

/** A stored `fixedIn`: absent is no fix yet, a version is the fix, anything else is damage (`false`). */
const storedFixOf = (value: unknown): string | undefined | false => {
  if (value === undefined) return undefined
  return (typeof value === 'string' ? normalizeVersion(value) : undefined) ?? false
}

/**
 * An advisory read back from the kept check file, rebuilt field by field
 * through the same printable reading as a fresh one: the file is outside the
 * process, and a hand-edited or damaged one must print no more than a reply.
 */
const storedAdvisoryOf = (value: unknown): ReleaseAdvisory | undefined => {
  const fields = fieldsOf(value) ?? {}
  const id = textOf(fields['id'])
  const severity = textOf(fields['severity'])
  const summary = textOf(fields['summary'], SUMMARY_MAX)
  const fixedIn = storedFixOf(fields['fixedIn'])
  if (id === undefined || severity === undefined || summary === undefined || fixedIn === false) {
    return undefined
  }
  return { id, severity, summary, url: advisoryUrlOf(fields['url']) ?? advisoryPageOf(id), fixedIn }
}

const storedAdvisoriesOf = (value: unknown): readonly ReleaseAdvisory[] | undefined => {
  if (!Array.isArray(value) || value.length === 0) return undefined
  const advisories = value.map(storedAdvisoryOf)
  return advisories.every((advisory) => advisory !== undefined)
    ? (advisories as readonly ReleaseAdvisory[])
    : undefined
}

/**
 * A stored status read back, kept only when it is one a notice repeats —
 * `update-available` or `security-update` — and well formed: `latest` a
 * version, each advisory complete. Anything else, a hand-edited or older file
 * included, reads as no stored status.
 */
export const storedNoticeStatus = (value: unknown): ReleaseStatus | undefined => {
  const fields = fieldsOf(value)
  const current = textOf(fields?.['current'])
  const latest =
    typeof fields?.['latest'] === 'string' ? normalizeVersion(fields['latest']) : undefined
  if (fields === undefined || current === undefined || latest === undefined) return undefined
  if (fields['level'] === 'update-available') return { level: 'update-available', current, latest }
  const advisories =
    fields['level'] === 'security-update' ? storedAdvisoriesOf(fields['advisories']) : undefined
  return advisories === undefined
    ? undefined
    : { level: 'security-update', current, latest, advisories }
}
