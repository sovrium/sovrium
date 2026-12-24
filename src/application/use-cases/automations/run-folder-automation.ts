/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `folder` trigger's runs ([internal ref] D7): the record of handled files, and
 * the run started for each file version that finished arriving.
 *
 * A version runs once: it is claimed in the automation's record first (one
 * statement, `FolderFileRecordRepository.claim`), and only the claim that
 * changed the row starts the run, so two servers watching one folder on one
 * PostgreSQL database start it once. A paused automation claims nothing: its
 * files stay outside its record, and the first look after its resume starts
 * them. The run itself goes through the same admission as every trigger: it
 * waits `queued` for a slot, never refused.
 */

import { Effect } from 'effect'
import { FolderFileRecordRepository } from '@/application/ports/repositories/automations/folder-file-record-repository'
import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import {
  declaredFolderWatches,
  folderTriggerFile,
  folderVersionKey,
  type FolderFileVersion,
} from '@/domain/models/app/automations/trigger/folder-trigger-service'
import { triggersOfType } from '@/domain/models/app/automations/trigger-entries-service'
import { defaultActionHandlers } from './action-handlers'
import { loadPausedAutomationNames } from './paused-automation-names'
import {
  executeAutomationRun,
  type ExecuteAutomationRunRequirements,
  type RunAutomationError,
  type RunAutomationResult,
} from './run-automation'
import type { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import type { AutomationRepository } from '@/application/ports/repositories/automations/automation-repository'
import type {
  FolderFileRecordDatabaseError,
  FolderWatchKey,
} from '@/application/ports/repositories/automations/folder-file-record-repository'
import type { App } from '@/domain/models/app'

type Automation = NonNullable<App['automations']>[number]

/** The record of handled files of `key`, or `undefined` when the folder was never looked at. */
export const readFolderRecord = (
  key: FolderWatchKey
): Effect.Effect<
  ReadonlyMap<string, string> | undefined,
  FolderFileRecordDatabaseError,
  FolderFileRecordRepository
> =>
  Effect.flatMap(FolderFileRecordRepository, (record) => record.read(key)).pipe(
    Effect.withSpan('automations.folder.read-record')
  )

/**
 * The first look at a folder: every file there now is recorded as handled,
 * and none starts a run. Answers the record it wrote.
 */
export const recordFolderAsSeen = (
  key: FolderWatchKey,
  versions: readonly FolderFileVersion[]
): Effect.Effect<
  ReadonlyMap<string, string>,
  FolderFileRecordDatabaseError,
  FolderFileRecordRepository
> =>
  Effect.gen(function* () {
    const entries = versions.map((version) => ({
      path: version.path,
      version: folderVersionKey(version),
    }))
    yield* (yield* FolderFileRecordRepository).baseline(key, entries)
    return new Map(entries.map((entry) => [entry.path, entry.version] as const))
  }).pipe(Effect.withSpan('automations.folder.record-as-seen'))

/** Forget the files a complete look no longer found. */
export const forgetFolderFiles = (
  key: FolderWatchKey,
  paths: readonly string[]
): Effect.Effect<void, FolderFileRecordDatabaseError, FolderFileRecordRepository> =>
  paths.length === 0
    ? Effect.void
    : Effect.flatMap(FolderFileRecordRepository, (record) => record.forget(key, paths)).pipe(
        Effect.withSpan('automations.folder.forget-files')
      )

/** Whether `automation` is paused or switched off now: its files wait outside its record. */
export const isFolderAutomationHeld = (
  automation: Automation
): Effect.Effect<boolean, never, AutomationPauseRepository> =>
  Effect.map(
    loadPausedAutomationNames,
    (paused) => !isAutomationOperationallyEnabled(automation, paused)
  ).pipe(Effect.withSpan('automations.folder.is-held'))

/** Claim `version` in the record of `key`: `true` when this call is the one that starts its run. */
export const claimFolderVersion = (
  key: FolderWatchKey,
  version: FolderFileVersion
): Effect.Effect<boolean, FolderFileRecordDatabaseError, FolderFileRecordRepository> =>
  Effect.flatMap(FolderFileRecordRepository, (record) =>
    record.claim(key, { path: version.path, version: folderVersionKey(version) })
  ).pipe(Effect.withSpan('automations.folder.claim-version'))

/** One run of a `folder`-triggered automation, for one file version it claimed. */
export interface RunFolderAutomationInput {
  readonly app: App
  readonly automation: Automation
  readonly folder: string
  readonly version: FolderFileVersion
  /** The automation's definition id, resolved once for its watch. */
  readonly automationId: Effect.Effect<string, RunAutomationError, AutomationRepository>
}

/**
 * Run `automation` for the file version it claimed: its trigger data names
 * the file (`trigger.data.file`), and the run is recorded under the `folder`
 * entry that watches that folder.
 */
export const runFolderAutomation = (
  input: RunFolderAutomationInput
): Effect.Effect<
  RunAutomationResult | undefined,
  RunAutomationError,
  ExecuteAutomationRunRequirements
> =>
  Effect.gen(function* () {
    const trigger = triggersOfType(input.automation, 'folder').find(
      (entry) => entry.folder === input.folder
    )
    if (trigger === undefined) return undefined
    const automationId = yield* input.automationId
    return yield* executeAutomationRun({
      name: input.automation.name,
      automation: input.automation,
      trigger,
      automationId,
      app: input.app,
      triggerData: { type: 'folder', file: folderTriggerFile(input.folder, input.version) },
      handlers: defaultActionHandlers,
      userId: undefined,
    })
  }).pipe(Effect.withSpan('automations.run-folder-automation'))

/**
 * Forget the record of every watch the config no longer declares (a removed
 * automation, a folder no automation watches any more): its file names are
 * kept for nothing. A switched-off automation still declares its watches.
 * Answers how many watches were forgotten.
 */
export const forgetUndeclaredFolderRecords = (
  app: App
): Effect.Effect<number, FolderFileRecordDatabaseError, FolderFileRecordRepository> =>
  Effect.flatMap(FolderFileRecordRepository, (record) =>
    record.forgetUndeclared(declaredFolderWatches(app.automations ?? []))
  ).pipe(Effect.withSpan('automations.folder.forget-undeclared'))
