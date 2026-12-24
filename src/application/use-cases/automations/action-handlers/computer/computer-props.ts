/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { resolveAutomationMaxTransferBytes } from '@/domain/models/process-env/automation-transfer-bytes'
import type { AutomationContext } from '../shared'
import type { ComputerPlace, ComputerRun } from '@/application/ports/services/computer-host'

/**
 * What a `computer` file step reads of its rendered props ([internal ref] D2a): its
 * places, its `replace` switch, the size cap every file it moves answers to,
 * and where its failure is logged. Shared by the file and bucket handlers.
 */

/** A step's rendered props. */
export const propsOf = (
  action: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => (action['props'] ?? {}) as Readonly<Record<string, unknown>>

/** A prop as text, empty when absent. */
export const textProp = (props: Readonly<Record<string, unknown>>, prop: string): string => {
  const value = props[prop]
  return typeof value === 'string'
    ? value
    : value === undefined || value === null
      ? ''
      : String(value)
}

/**
 * A folder name as the step names it: text only. A step's folder is a literal
 * name, but an agent's arguments are whatever the model sent, and a list read
 * as text (`["payroll"]` → `payroll`) would name a folder its grant check
 * never saw: anything but text names no folder.
 */
export const folderProp = (props: Readonly<Record<string, unknown>>, prop: string): string => {
  const value = props[prop]
  return typeof value === 'string' ? value : ''
}

/** Whether `replace` is on, as written or rendered. */
export const replaceOf = (props: Readonly<Record<string, unknown>>): boolean =>
  props['replace'] === true || props['replace'] === 'true'

/** The step's source place: its `folder` and `path`. */
export const sourceOf = (props: Readonly<Record<string, unknown>>): ComputerPlace => ({
  folder: folderProp(props, 'folder'),
  path: textProp(props, 'path'),
})

/** The step's destination: `to` in `toFolder`, or in its own folder when none is named. */
export const destinationOf = (props: Readonly<Record<string, unknown>>): ComputerPlace => {
  const toFolder = folderProp(props, 'toFolder')
  return {
    folder: toFolder === '' ? folderProp(props, 'folder') : toFolder,
    path: textProp(props, 'to'),
  }
}

/** Where a failure of the step is logged: its automation and its name. */
export const whereOf = (
  action: Readonly<Record<string, unknown>>,
  automation: AutomationContext
): { readonly automation: string; readonly step: string } => ({
  automation: automation.name,
  step: String(action['name'] ?? ''),
})

/**
 * The run a host call is made for. A run with no id (one no run row records)
 * goes by its automation's name.
 */
export const runOf = (automation: AutomationContext): ComputerRun => ({
  runId: automation.runId ?? automation.name,
  automation: automation.name,
})

/** The most bytes one file may hold (`SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES`). */
export const transferCap: Effect.Effect<number> = Effect.gen(function* () {
  return resolveAutomationMaxTransferBytes(yield* ProcessEnv)
}).pipe(Effect.withSpan('automations.computer-transfer-cap'))
