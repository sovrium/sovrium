/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The root of a call chain: the run that started it.
 *
 * A run `automation/call` starts is started by its own `automation-call`
 * entry, which says nothing about who started the work. A step judged on who
 * may run it (`email/unsuppress`) is judged on the run at the root of the
 * chain instead, so each called run records that root — its automation and the
 * trigger entry that started it — beside the input it was handed. Recorded
 * with the run's trigger data, it survives a pause and a resume; handed down
 * by each call, it survives any number of hops, in either mode.
 */

/** The run at the root of a call chain: its automation and the entry that started it. */
export interface RunChainRoot {
  readonly automation: string
  readonly type: string
  readonly name: string
}

type TriggerDataLike = Readonly<Record<string, unknown>>

/** A trigger entry as `{ type, name }`, or `undefined` when the value is not one. */
const entryOf = (value: unknown): { readonly type: string; readonly name: string } | undefined => {
  if (value === null || typeof value !== 'object') return undefined
  const { type, name } = value as { readonly type?: unknown; readonly name?: unknown }
  return typeof type === 'string' && typeof name === 'string' ? { type, name } : undefined
}

/**
 * Whether another automation called this run: its recorded data names a
 * caller or a call depth, or its context places it below one. Either is
 * enough, so a resumed run (its context rebuilt at depth 0) still counts.
 */
export const isCalledRun = (triggerData: TriggerDataLike, callDepth: number | undefined): boolean =>
  (callDepth ?? 0) > 0 ||
  typeof triggerData['caller'] === 'string' ||
  typeof triggerData['depth'] === 'number'

/** The root a called run recorded, or `undefined` when it recorded none it can read. */
export const recordedChainRootOf = (triggerData: TriggerDataLike): RunChainRoot | undefined => {
  const recorded = triggerData['chainRoot']
  const entry = entryOf(recorded)
  if (entry === undefined) return undefined
  const { automation } = recorded as { readonly automation?: unknown }
  return typeof automation === 'string' ? { automation, ...entry } : undefined
}

/**
 * The root a run hands to the automation it calls: the root it was handed when
 * it was called itself, else its own automation and the entry that started it
 * (`startedBy`). `undefined` when neither can be read: the called run then has
 * no root, and a step judged on the root refuses itself.
 */
export const chainRootForCallee = (
  callerName: string,
  callerTriggerData: TriggerDataLike,
  callerDepth: number | undefined
): RunChainRoot | undefined => {
  if (isCalledRun(callerTriggerData, callerDepth)) return recordedChainRootOf(callerTriggerData)
  const startedBy = entryOf(callerTriggerData['startedBy'])
  return startedBy === undefined ? undefined : { automation: callerName, ...startedBy }
}
