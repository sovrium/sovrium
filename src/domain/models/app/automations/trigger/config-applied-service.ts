/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** How the configuration came to be applied. */
export type ConfigApplySource = 'start' | 'reload'

/** A digest per page path, or per config file relative to the config's directory. */
export type DigestMap = Readonly<Record<string, string>>

/** The configuration a process is applying, as checksums: never its content. */
export interface ConfigApplyState {
  /** Checksum of the whole configuration. */
  readonly version: string
  readonly pageHashes: DigestMap
  /** Undefined when the files were not read (a configuration passed whole). */
  readonly fileHashes: DigestMap | undefined
}

/** An apply already recorded. */
export interface RecordedConfigApply extends ConfigApplyState {
  /** Empty on the first apply. */
  readonly previousVersion: string
  readonly generation: number
}

/** The row an apply inserts, if absent. */
export interface ConfigApplyClaim extends RecordedConfigApply {
  readonly source: ConfigApplySource
  readonly appliedAt: Date
}

/** What a `config-applied` run receives as `trigger.data`. */
export interface ConfigAppliedTriggerData {
  readonly type: 'config-applied'
  readonly version: string
  /** Absent the first time. */
  readonly previousVersion?: string
  readonly source: ConfigApplySource
  readonly files: readonly string[]
  readonly pages: readonly string[]
  readonly appliedAt: string
}

/** The keys present on one side only, or whose digests differ, sorted. */
export const changedKeys = (before: DigestMap, after: DigestMap): readonly string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => before[key] !== after[key])
    .toSorted()

/**
 * Whether `current` is a new apply after `latest`, and if so the row it
 * claims. `undefined` when the latest apply is this very configuration: a
 * restart, or a reload that changed nothing a checksum sees. Otherwise the
 * claim names the version it replaces and is one generation later. Whether
 * it is announced is the ledger's: a version the database recorded before is
 * never recorded again, so a return to an earlier configuration announces
 * nothing.
 */
export const planConfigApply = (
  latest: RecordedConfigApply | undefined,
  current: ConfigApplyState,
  context: { readonly source: ConfigApplySource; readonly appliedAt: Date }
): ConfigApplyClaim | undefined =>
  latest?.version === current.version
    ? undefined
    : {
        ...current,
        previousVersion: latest?.version ?? '',
        generation: (latest?.generation ?? 0) + 1,
        source: context.source,
        appliedAt: context.appliedAt,
      }

/**
 * The run's `trigger.data` for a claimed apply, compared with the apply it
 * replaces: the pages and files added, removed or changed. A map the earlier
 * apply did not record reads as empty, so everything present now is listed.
 * No files are listed when this apply read none.
 */
export const configAppliedTriggerData = (
  claim: ConfigApplyClaim,
  replaced: RecordedConfigApply | undefined
): ConfigAppliedTriggerData => ({
  type: 'config-applied',
  version: claim.version,
  ...(claim.previousVersion === '' ? {} : { previousVersion: claim.previousVersion }),
  source: claim.source,
  files:
    claim.fileHashes === undefined ? [] : changedKeys(replaced?.fileHashes ?? {}, claim.fileHashes),
  pages: changedKeys(replaced?.pageHashes ?? {}, claim.pageHashes),
  appliedAt: claim.appliedAt.toISOString(),
})
