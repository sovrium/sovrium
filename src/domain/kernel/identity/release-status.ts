/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { compareVersions, normalizeVersion } from '../markdown/release-notes-selection'
import { terminalText } from '../sanitize/terminal-text'
import { SOVRIUM_GITHUB_REPO } from './release-signature'
import { parseVersionRange, rangeCoversVersion } from './version-range'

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
 * check file, which holds what the network said) and is shown to an operator:
 * in a terminal, on the console, in the instance read and in the weekly email.
 * So it is made printable here, once, through {@link terminalText}: no escape
 * sequence or line break of a reply reaches any of them, nor the stored file.
 */

/** Why a read of the API host gave no answer. */
export type ReleaseReadFailure =
  /** The API quota is spent; `reset` is the epoch second it refills, when GitHub said. */
  | { readonly kind: 'rate-limited'; readonly reset: number | undefined }
  | { readonly kind: 'http'; readonly status: number }
  /** An answer came, but its body is not what was asked (a captive portal's page, JSON of another shape). */
  | { readonly kind: 'unreadable'; readonly status: number; readonly contentType: string }
  | { readonly kind: 'network' }

/** What asking for the newest release came to; `given` when the caller named the version. */
export type LatestVersionLookup =
  | { readonly kind: 'ok'; readonly version: string; readonly via: 'api' | 'download' | 'given' }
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

/** A JSON object's fields, or undefined for any other value. */
export const fieldsOf = (value: unknown): Fields | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : undefined

/** The longest advisory summary printed; GitHub's own limit is 1024 characters. */
export const SUMMARY_MAX = 300

/** The longest identifier, severity, version or address printed. */
const FIELD_MAX = 200

/** A non-empty string value, trimmed and made printable, or undefined. */
export const textFieldOf = (value: unknown, maxLength = FIELD_MAX): string | undefined =>
  typeof value === 'string' && value.trim().length > 0
    ? terminalText(value.trim(), maxLength)
    : undefined

/** The version a value names, or undefined when it names none or is longer than a version is. */
export const versionFieldOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= FIELD_MAX ? normalizeVersion(value) : undefined

/**
 * An advisory page address: an `https:` URL with nothing a terminal would act
 * on, and whole, since one cut at its longest (the ellipsis) leads nowhere.
 */
export const advisoryUrlOf = (value: unknown): string | undefined => {
  const url = textFieldOf(value)
  return url !== undefined && /^https:\/\/[^\s\\…]+$/.test(url) ? url : undefined
}

/** The address GitHub gives an advisory of the repository, from its identifier. */
export const advisoryPageOf = (id: string): string =>
  `https://github.com/${SOVRIUM_GITHUB_REPO}/security/advisories/${encodeURIComponent(id)}`

/** The version a `patched_versions` value names (`0.49.0`, `>= 0.49.0`), or undefined. */
const patchedVersionOf = (value: unknown): string | undefined => {
  const token = /\d+\.\d+\.\d+[^\s,]*/.exec(textFieldOf(value) ?? '')?.[0]
  return token === undefined ? undefined : normalizeVersion(token)
}

/** The entries of an advisory's `vulnerabilities[]` that name the `sovrium` package. */
const sovriumVulnerabilities = (vulnerabilities: unknown): readonly Fields[] =>
  (Array.isArray(vulnerabilities) ? vulnerabilities : [])
    .map(fieldsOf)
    .filter(
      (entry): entry is Fields =>
        entry !== undefined && fieldsOf(entry['package'])?.['name'] === 'sovrium'
    )

/**
 * Whether an entry of `vulnerabilities[]` covers `version`: its range says so.
 * An entry that gives no range, or one nobody can read, covers every version
 * before the fix it names, and every version while it names none: it is no
 * proof that a version is safe.
 */
const entryCoversVersion = (entry: Fields, version: string): boolean => {
  const range = entry['vulnerable_version_range']
  if (typeof range === 'string' && parseVersionRange(range) !== undefined) {
    return rangeCoversVersion(range, version)
  }
  const fix = patchedVersionOf(entry['patched_versions'])
  const judged = normalizeVersion(version.replace(/\+.*$/, ''))
  return fix === undefined || judged === undefined || compareVersions(judged, fix) < 0
}

/** The `sovrium` entry of `vulnerabilities[]` that covers `version`. */
const coveringVulnerability = (vulnerabilities: unknown, version: string): Fields | undefined =>
  sovriumVulnerabilities(vulnerabilities).find((entry) => entryCoversVersion(entry, version))

const coveringAdvisory = (raw: unknown, version: string): ReleaseAdvisory | undefined => {
  const advisory = fieldsOf(raw)
  const id = textFieldOf(advisory?.['ghsa_id'])
  if (advisory === undefined || id === undefined || advisory['state'] !== 'published') {
    return undefined
  }
  const vulnerability = coveringVulnerability(advisory['vulnerabilities'], version)
  if (vulnerability === undefined) return undefined
  return {
    id,
    severity: textFieldOf(advisory['severity']) ?? 'unknown severity',
    summary: textFieldOf(advisory['summary'], SUMMARY_MAX) ?? 'No summary',
    url: advisoryUrlOf(advisory['html_url']) ?? advisoryPageOf(id),
    fixedIn: patchedVersionOf(vulnerability['patched_versions']),
  }
}

/** Where a severity word stands, gravest first; a word GitHub does not use comes last. */
const SEVERITY_RANK: ReadonlyMap<string, number> = new Map([
  ['critical', 0],
  ['high', 1],
  ['medium', 2],
  ['moderate', 2],
  ['low', 3],
])

const severityRankOf = (advisory: { readonly severity: string }): number =>
  SEVERITY_RANK.get(advisory.severity.toLowerCase()) ?? SEVERITY_RANK.size

/**
 * Advisories as an operator reads them: critical, high, medium (or moderate),
 * low, then any other word, and by identifier within one severity.
 */
export const gravestFirst = <A extends { readonly id: string; readonly severity: string }>(
  advisories: readonly A[]
): readonly A[] =>
  advisories.toSorted(
    (a, b) => severityRankOf(a) - severityRankOf(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  )

/** The most advisories a status holds; what is past it is the least grave. */
export const ADVISORIES_MAX = 100

/** Whether `latest` is a later release than `current`, whose build metadata orders nothing. */
const isLaterRelease = (latest: string, current: string): boolean =>
  compareVersions(latest, current.replace(/\+.*$/, '')) > 0

/** An advisory that covers a version, beside the entry of GitHub's list it was read from. */
interface CoveringEntry extends ReleaseAdvisory {
  readonly raw: unknown
}

/** The covering entries of GitHub's list, gravest first, then cut to {@link ADVISORIES_MAX}. */
const coveringEntries = (
  advisories: readonly unknown[],
  version: string
): readonly CoveringEntry[] =>
  gravestFirst(
    advisories.flatMap((raw) => {
      const advisory = coveringAdvisory(raw, version)
      return advisory === undefined ? [] : [{ ...advisory, raw }]
    })
  ).slice(0, ADVISORIES_MAX)

/**
 * The advisories of a GitHub `security-advisories` list that count against
 * `version`, gravest first: `published` ones only (a draft, triage, closed or
 * withdrawn advisory never does), one of whose entries for the `sovrium`
 * package covers it ({@link entryCoversVersion}). An advisory of another shape,
 * or with no entry for the package, is left out. The list is
 * ordered before it is cut to {@link ADVISORIES_MAX}, so a long one never
 * drops a grave advisory for a minor one.
 */
export const advisoriesCovering = (
  advisories: readonly unknown[],
  version: string
): readonly ReleaseAdvisory[] =>
  coveringEntries(advisories, version).map(({ raw: _raw, ...advisory }) => advisory)

/** A covering advisory, with whether installing the version compared with ends the exposure. */
export interface ComparedAdvisory extends ReleaseAdvisory {
  readonly fixedByLatest: boolean
}

/**
 * Whether installing `latest` over `current` ends the exposure to an advisory:
 * `latest` is a later release, a fix is named at or before it, and no entry of
 * the advisory for the `sovrium` package still covers it. A fix alone is not
 * enough: a range widened after an incomplete one says so. Judged as the running
 * version is, so the answers before and after the upgrade agree.
 */
const fixedByLatest = (
  { raw, fixedIn }: CoveringEntry,
  { current, latest }: { readonly current: string; readonly latest: string }
): boolean =>
  isLaterRelease(latest, current) &&
  fixedIn !== undefined &&
  compareVersions(fixedIn, latest) <= 0 &&
  sovriumVulnerabilities(fieldsOf(raw)?.['vulnerabilities']).every(
    (entry) => !entryCoversVersion(entry, latest)
  )

/** {@link advisoriesCovering} `current`, each judged against `latest`. */
export const advisoriesCompared = (
  advisories: readonly unknown[],
  versions: { readonly current: string; readonly latest: string }
): readonly ComparedAdvisory[] =>
  coveringEntries(advisories, versions.current).map((entry) => {
    const { raw: _raw, ...advisory } = entry
    return { ...advisory, fixedByLatest: fixedByLatest(entry, versions) }
  })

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
  const newer = isLaterRelease(latest.version, current)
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
 * Whether a release answers the advisories covering `current`: a newer one
 * exists and it, or one before it, fixes at least one of them.
 */
export const upgradeFixesSome = (affected: {
  readonly current: string
  readonly latest: string
  readonly advisories: readonly { readonly fixedIn: string | null | undefined }[]
}): boolean =>
  isLaterRelease(affected.latest, affected.current) &&
  affected.advisories.some(({ fixedIn }) => fixedIn !== undefined && fixedIn !== null)

/**
 * Whether upgrading helps: a newer release exists and either no advisory is
 * listed or one of them is fixed in a release. When every advisory covering
 * the running version is unfixed, the advisory pages are where to look.
 */
export const upgradeHelps = (status: ReleaseStatus): boolean => {
  if (status.level === 'update-available') return true
  return status.level === 'security-update' && upgradeFixesSome(status)
}
