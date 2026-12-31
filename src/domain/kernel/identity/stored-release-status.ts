/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  ADVISORIES_MAX,
  advisoryPageOf,
  advisoryUrlOf,
  fieldsOf,
  SUMMARY_MAX,
  textFieldOf,
  versionFieldOf,
  type ReleaseAdvisory,
  type ReleaseReadFailure,
  type ReleaseStatus,
  type UnknownCause,
} from './release-status'

/**
 * A release status read back from the kept check file: all four levels, each
 * rebuilt field by field. The file is outside the process, so a hand-edited,
 * older or damaged one reads as no stored status rather than as good news.
 */

/** A stored `fixedIn`: absent is no fix yet, a version is the fix, anything else is damage (`false`). */
const storedFixOf = (value: unknown): string | undefined | false => {
  if (value === undefined) return undefined
  return versionFieldOf(value) ?? false
}

/**
 * An advisory read back from the kept check file, rebuilt field by field
 * through the same printable reading as a fresh one: the file is outside the
 * process, and a hand-edited or damaged one must print no more than a reply.
 */
const storedAdvisoryOf = (value: unknown): ReleaseAdvisory | undefined => {
  const fields = fieldsOf(value) ?? {}
  const id = textFieldOf(fields['id'])
  const severity = textFieldOf(fields['severity'])
  const summary = textFieldOf(fields['summary'], SUMMARY_MAX)
  const fixedIn = storedFixOf(fields['fixedIn'])
  if (id === undefined || severity === undefined || summary === undefined || fixedIn === false) {
    return undefined
  }
  return { id, severity, summary, url: advisoryUrlOf(fields['url']) ?? advisoryPageOf(id), fixedIn }
}

/** The stored advisories, or undefined for none, for a damaged one, or for more than a check keeps. */
const storedAdvisoriesOf = (value: unknown): readonly ReleaseAdvisory[] | undefined => {
  if (!Array.isArray(value) || value.length === 0 || value.length > ADVISORIES_MAX) return undefined
  const advisories = value.map(storedAdvisoryOf)
  return advisories.every((advisory) => advisory !== undefined)
    ? (advisories as readonly ReleaseAdvisory[])
    : undefined
}

/** An HTTP status as a reply carries one. */
const httpStatusOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : undefined

/** Why a read gave no answer, as stored, or undefined when it is not one of the four reasons. */
const storedFailureOf = (value: unknown): ReleaseReadFailure | undefined => {
  const fields = fieldsOf(value) ?? {}
  const { kind, reset } = fields
  if (kind === 'network') return { kind }
  if (kind === 'rate-limited') {
    return { kind, reset: typeof reset === 'number' && reset > 0 ? reset : undefined }
  }
  const status = httpStatusOf(fields['status'])
  if (status === undefined) return undefined
  if (kind === 'http') return { kind, status }
  const contentType = textFieldOf(fields['contentType'])
  return kind === 'unreadable' && contentType !== undefined
    ? { kind, status, contentType }
    : undefined
}

const storedCauseOf = (value: unknown): UnknownCause | undefined => {
  const fields = fieldsOf(value) ?? {}
  const { kind } = fields
  if (kind === 'network-disabled') return { kind }
  const failure = storedFailureOf(fields['failure'])
  return (kind === 'latest-unread' || kind === 'advisories-unread') && failure !== undefined
    ? { kind, failure }
    : undefined
}

type Fields = NonNullable<ReturnType<typeof fieldsOf>>

/** An update, with why its advisories are unread; a damaged reason is damage, never "read". */
const storedUpdateOf = (
  fields: Fields,
  current: string,
  latest: string
): ReleaseStatus | undefined => {
  if (fields['advisoriesUnread'] === undefined) {
    return { level: 'update-available', current, latest }
  }
  const advisoriesUnread = storedFailureOf(fields['advisoriesUnread'])
  return advisoriesUnread === undefined
    ? undefined
    : { level: 'update-available', current, latest, advisoriesUnread }
}

/** A status that names the newest release: every level but `unknown`. */
const storedKnownStatusOf = (fields: Fields, current: string): ReleaseStatus | undefined => {
  const latest = versionFieldOf(fields['latest'])
  if (latest === undefined) return undefined
  if (fields['level'] === 'up-to-date') return { level: 'up-to-date', current, latest }
  if (fields['level'] === 'update-available') return storedUpdateOf(fields, current, latest)
  const advisories =
    fields['level'] === 'security-update' ? storedAdvisoriesOf(fields['advisories']) : undefined
  return advisories === undefined
    ? undefined
    : { level: 'security-update', current, latest, advisories }
}

/**
 * A stored status read back when it is well formed: `latest` a version, each
 * advisory complete, each failure one of the reasons a read gives. Anything
 * else, an older file included, reads as no stored status.
 */
export const storedReleaseStatus = (value: unknown): ReleaseStatus | undefined => {
  const fields = fieldsOf(value)
  const current = textFieldOf(fields?.['current'])
  if (fields === undefined || current === undefined) return undefined
  if (fields['level'] !== 'unknown') return storedKnownStatusOf(fields, current)
  const cause = storedCauseOf(fields['cause'])
  return cause === undefined ? undefined : { level: 'unknown', current, cause }
}
