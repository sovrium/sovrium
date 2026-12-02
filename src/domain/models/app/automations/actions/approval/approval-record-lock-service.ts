/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * The tables a locking approval request (`approval/request` with
 * `props.record.lock: true`) may freeze a record of: the literal
 * `record.table` of every such step, however deeply a loop or a branch nests
 * it. Only these tables carry the lock trigger; every other table pays
 * nothing on its updates and deletions.
 *
 * A templated table (`{{…}}`) names no table here: validate refuses it with
 * `lock: true` (`approval-record-lock-validation.ts`), so a config that boots
 * holds none. Pure; reads the config as written or decoded alike.
 *
 * A request on whole tables (`props.tables`) names its tables literally, and
 * with `lock: true` freezes them: {@link freezingTablesOf} lists those.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** Whether `value` is a template the run renders (`{{…}}`). */
export const isTemplated = (value: string): boolean => value.includes('{{')

/**
 * Every approval-request step reachable from `value`: a step nests steps only
 * under `actions`, `paths[].actions`, `props.actions` and `props.paths`.
 */
export const approvalRequestStepsOf = (value: unknown): readonly RawRecord[] => {
  if (Array.isArray(value)) return value.flatMap(approvalRequestStepsOf)
  if (!isRecord(value)) return []
  const self = value['type'] === 'approval' && value['operator'] === 'request' ? [value] : []
  const props = isRecord(value['props']) ? value['props'] : {}
  const nested = [value['actions'], value['paths'], props['actions'], props['paths']].flatMap(
    approvalRequestStepsOf
  )
  return [...self, ...nested]
}

/** The `props.record` of a step declaring `lock: true`, or `undefined`. */
export const lockingRecordOf = (step: RawRecord): RawRecord | undefined => {
  const { record } = isRecord(step['props']) ? step['props'] : {}
  return isRecord(record) && record['lock'] === true ? record : undefined
}

/**
 * The app tables a locking request names, each once, in the order the
 * automations first name them.
 */
export const lockingTablesOf = (automations: unknown): readonly string[] => {
  const steps = Array.isArray(automations)
    ? automations
        .filter(isRecord)
        .flatMap((automation) => approvalRequestStepsOf(automation['actions']))
    : []
  const tables = steps.flatMap((step) => {
    const table = lockingRecordOf(step)?.['table']
    return typeof table === 'string' && table !== '' && !isTemplated(table) ? [table] : []
  })
  return [...new Set(tables)]
}

/** The `props.tables` of a step naming whole tables, or `undefined`. */
export const requestTablesOf = (step: RawRecord): RawRecord | undefined => {
  const { tables } = isRecord(step['props']) ? step['props'] : {}
  return isRecord(tables) ? tables : undefined
}

/** The names a `props.tables` lists, as written (a non-string entry is skipped). */
export const tableNamesOf = (tables: RawRecord): readonly string[] =>
  Array.isArray(tables['names'])
    ? tables['names'].filter((name): name is string => typeof name === 'string')
    : []

/**
 * The app tables a locking table request (`props.tables.lock: true`) freezes,
 * each once, in the order the automations first name them. Only these tables
 * carry the freeze in their lock trigger (`approval-lock-triggers.ts`); a
 * templated name names none, validate refusing it.
 */
export const freezingTablesOf = (automations: unknown): readonly string[] => {
  const steps = Array.isArray(automations)
    ? automations
        .filter(isRecord)
        .flatMap((automation) => approvalRequestStepsOf(automation['actions']))
    : []
  const tables = steps.flatMap((step) => {
    const requested = requestTablesOf(step)
    if (requested?.['lock'] !== true) return []
    return tableNamesOf(requested).filter((name) => name !== '' && !isTemplated(name))
  })
  return [...new Set(tables)]
}
