/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { lockTriggerRefusalOf } from './approval-lock-trigger-validation'
import {
  approvalRequestStepsOf,
  isTemplated,
  lockingRecordOf,
  requestTablesOf,
  tableNamesOf,
} from './approval-record-lock-service'

/**
 * What a locking approval request (`props.record.lock: true`) may name,
 * refused at validation.
 *
 *   - A `record.table` written as a template. The lock lives in a trigger on
 *     the tables locking requests name, installed at every start from the
 *     config, so a table the run only learns at run time would carry none:
 *     the request would claim a lock nothing enforces.
 *   - A trigger outside the allow-list of `approval-lock-trigger-validation`,
 *     whatever the record is read from: a record read from an open table, or
 *     written literally, can still be frozen by anyone who can fire it.
 *
 * A request on whole tables (`props.tables`) names each table literally, once,
 * among the app's tables, keeps `record` out, and with `lock: true` is raised
 * only by a trigger on the same allow-list.
 *
 * Each message names the automation and the step. Runs over the config as
 * written, at the shared decode boundary. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** The refusals of one locking step of `automation`. */
const stepRefusals = (
  config: RawRecord,
  automation: RawRecord,
  step: RawRecord
): readonly string[] => {
  const record = lockingRecordOf(step)
  if (record === undefined) return []
  const where = `Automation '${String(automation['name'] ?? '(unnamed)')}', step '${String(step['name'] ?? '(unnamed)')}'`
  const { table } = record
  const templatedTable =
    typeof table === 'string' && isTemplated(table)
      ? [
          `${where}: a request with \`record.lock: true\` must name its \`record.table\` literally, not as a template — the lock is put on the tables locking requests name when the app starts.`,
        ]
      : []
  const openTrigger = lockTriggerRefusalOf(config, automation, where, 'record')
  return [...templatedTable, ...(openTrigger === undefined ? [] : [openTrigger])]
}

/** The names of the app's tables, as written. */
const appTableNamesOf = (config: RawRecord): ReadonlySet<string> =>
  new Set(
    (Array.isArray(config['tables']) ? config['tables'].filter(isRecord) : []).flatMap((table) =>
      typeof table['name'] === 'string' ? [table['name']] : []
    )
  )

/** Each name `names` lists more than once, once. */
const namedTwice = (names: readonly string[]): readonly string[] => [
  ...new Set(names.filter((name, index) => names.indexOf(name) !== index)),
]

/**
 * The refusals of one step raised on whole tables (`props.tables`): both
 * `record` and `tables`, a name written as a template, a name that is no
 * table of the app, a name given twice, and a locking request any caller could
 * raise. A request that does not lock is accepted from any trigger.
 */
const tableStepRefusals = (
  config: RawRecord,
  automation: RawRecord,
  step: RawRecord
): readonly string[] => {
  const requested = requestTablesOf(step)
  if (requested === undefined) return []
  const where = `Automation '${String(automation['name'] ?? '(unnamed)')}', step '${String(step['name'] ?? '(unnamed)')}'`
  const props = isRecord(step['props']) ? step['props'] : {}
  const names = tableNamesOf(requested)
  const known = appTableNamesOf(config)
  const open =
    requested['lock'] === true
      ? lockTriggerRefusalOf(config, automation, where, 'tables')
      : undefined
  return [
    ...(props['record'] === undefined
      ? []
      : [
          `${where}: a request is raised on one record or on whole tables: keep \`record\` or \`tables\`, not both.`,
        ]),
    ...(names.some(isTemplated)
      ? [`${where}: \`tables.names\` must name each table literally, not as a template.`]
      : []),
    ...names
      .filter((name) => !isTemplated(name) && !known.has(name))
      .map(
        (name) => `${where}: \`tables.names\` names '${name}', which is not a table of this app.`
      ),
    ...namedTwice(names).map((name) => `${where}: \`tables.names\` names '${name}' twice.`),
    ...(open === undefined ? [] : [open]),
  ]
}

/**
 * Refuse every locking approval request whose table is a template, or raised
 * by a trigger outside the allow-list; and every request on whole tables
 * naming them wrongly, or freezing them from a trigger outside the list.
 *
 * @returns one message per refusal, empty when every locking request is sound
 */
export function validateApprovalRecordLocks(config: unknown): readonly string[] {
  if (!isRecord(config)) return []
  const { automations } = config
  if (!Array.isArray(automations)) return []
  return automations
    .filter(isRecord)
    .flatMap((automation) =>
      approvalRequestStepsOf(automation['actions']).flatMap((step) => [
        ...stepRefusals(config, automation, step),
        ...tableStepRefusals(config, automation, step),
      ])
    )
}
