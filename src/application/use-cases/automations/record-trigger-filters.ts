/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import { judgeGroup, type GroupJudgement } from '@/domain/models/app/automations/condition-eval'
import {
  enteredView,
  type ViewDialect,
  type ViewFields,
} from '@/domain/models/app/automations/record-view-entry-service'
import {
  firstMatchingTrigger,
  triggersOfType,
  type TriggerOfType,
} from '@/domain/models/app/automations/trigger-entries-service'
import { transformRecord } from '@/domain/models/app/tables/record-transformer-service'
import { storedLinksAsLists } from '@/domain/models/app/tables/stored-links-filter-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { viewFiltersForReader } from '@/domain/models/app/tables/views/view-read-service'
import { hydratedFieldIdOf } from './hydrated-field-reference'
import { resolveTriggerInString } from './resolve-trigger-data'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'
import type { App } from '@/domain/models/app'
import type { PatternNotJudged } from '@/domain/models/app/automations/comparison-operators'
import type { ConditionGroup } from '@/domain/models/app/automations/conditions'
import type { RelativeDateClock } from '@/domain/models/app/pages/components/relative-date-filter'

/** The conditions of one group that were not judged. */
type GroupUnjudged = GroupJudgement['unjudged']

/**
 * Trigger-time condition evaluation for record triggers.
 *
 * The IMPURE half of record-trigger conditions: resolving a condition's `field`
 * against the triggering record, which needs the template engine. The pure
 * half — the operator semantics — is the COMPARATORS table in
 * `@/domain/models/app/automations/comparison-operators`, shared verbatim with
 * `filter/continue` and `path/branch` so any schema-valid condition means the
 * same thing wherever it is written.
 *
 * That table covers the full ConditionGroup operator set defined in
 * `src/domain/models/app/automations/conditions.ts`. Coverage was widened from
 * the original T-3 canary subset (8 ops) to all 15 operators after a T-3 R-3
 * review flagged silent "schema-valid but never fires" drift on the missing
 * comparators.
 *
 * Condition `field` may be either a literal column name or a template
 * variable. The template shapes supported match the spec authoring
 * conventions in `record.spec.ts`:
 *   - `{{record.<field>}}`                    ← preferred (record-trigger context)
 *   - `{{trigger.data.record.<field>}}`         ← canonical engine context
 *   - `{{trigger.data.previousRecord.<field>}}` ← the row before an update
 *     (also `{{previousRecord.<field>}}`); empty on create and delete, where
 *     there is no previous row
 */

/** The row after the event, and the row before it when the event is an update. */
interface ConditionRows {
  readonly record: Readonly<Record<string, unknown>>
  readonly previousRecord: Readonly<Record<string, unknown>> | undefined
  readonly templates: TemplateRenderer
}

/**
 * Resolve a condition's `field` against the record context. A template
 * variable (`{{record.X}}`) substitutes the record value; a literal name
 * is read as a column lookup — same semantic as the action-handler filter
 * in `record.ts`'s `extractIdFromFilter`. A literal name of a hydrated user or
 * relationship field compares the id it stores, as the field reads when
 * rendered.
 */
const resolveLhs = (field: string, rows: ConditionRows): unknown => {
  const { record, previousRecord, templates } = rows
  const data = previousRecord === undefined ? { record } : { record, previousRecord }
  const ctx = { ...data, trigger: { data } }
  const resolved = resolveTriggerInString(field, ctx, templates)
  if (resolved !== field) return resolved
  const value = record[field]
  return hydratedFieldIdOf(value) ?? value
}

/**
 * Judge a ConditionGroup against the row after the event and, for an update,
 * the row before it — so a condition can name a transition ("now paid, and not
 * paid before") rather than only a state. Each `field` is resolved, then the
 * group is judged by the shared {@link judgeGroup}: an unknown operator fails
 * closed (it must never over-fire the trigger), and a `matches` pattern that
 * could not be judged counts as false and is listed.
 *
 * Logic defaults to `and` (all conditions must match), matching the schema's
 * documented default. `or` stops at the first match.
 */
export const judgeRecordTriggerCondition = (
  templates: TemplateRenderer,
  group: ConditionGroup,
  record: Readonly<Record<string, unknown>>,
  previousRecord?: Readonly<Record<string, unknown>>
): GroupJudgement => {
  const rows: ConditionRows = { record, previousRecord, templates }
  return judgeGroup({
    logic: group.logic ?? 'and',
    conditions: group.conditions.map((c) => ({
      field: resolveLhs(c.field, rows),
      operator: c.operator,
      value: c.value,
    })),
  })
}

/** Whether a ConditionGroup passes: see {@link judgeRecordTriggerCondition}. */
export const evaluateRecordTriggerCondition = (
  templates: TemplateRenderer,
  group: ConditionGroup,
  record: Readonly<Record<string, unknown>>,
  previousRecord?: Readonly<Record<string, unknown>>
): boolean => judgeRecordTriggerCondition(templates, group, record, previousRecord).passed

/**
 * Whether at least one of `watchFields` differs between the record before an
 * update and after it — the gate that narrows an update trigger to the columns
 * it watches.
 *
 * Both sides are read through the records API's own typing first. The two rows
 * seldom arrive in one shape: the previous row is read raw (a PostgreSQL
 * `numeric` is the string `'1'`) while the written one has been typed (`1`), so
 * a raw comparison saw every numeric watched field as changed — and a record
 * automation whose own write touched another column re-fired itself until the
 * loop limit stopped it.
 *
 * No `previousRecord` (create/delete, or a previous row that could not be read)
 * cannot be diffed and fails open: the trigger fires.
 */
export const watchFieldsChanged = (input: {
  readonly app: App
  readonly tableName: string
  readonly watchFields: readonly string[]
  readonly record: Readonly<Record<string, unknown>>
  readonly previousRecord: Readonly<Record<string, unknown>> | undefined
}): boolean => {
  const { app, tableName, watchFields, record, previousRecord } = input
  if (previousRecord === undefined) return true
  const typed = (row: Readonly<Record<string, unknown>>) =>
    transformRecord(row, { app, tableName }).fields as Readonly<Record<string, unknown>>
  const before = typed(previousRecord)
  const after = typed(record)
  return watchFields.some((field) => {
    // `!==` settles primitives; JSON settles an object-valued field. A
    // pragmatic safety net for the scalar columns watched in practice, not a
    // deep-equality contract.
    if (before[field] === after[field]) return false
    return JSON.stringify(before[field]) !== JSON.stringify(after[field])
  })
}

export interface RecordEventMatchInput {
  readonly app: App
  readonly tableName: string
  readonly event: 'create' | 'update' | 'delete' | 'restore'
  readonly record: Record<string, unknown>
  readonly previousRecord: Record<string, unknown> | undefined
  readonly pausedNames: ReadonlySet<string>
  /** The engine the app's views run on: the `enter` event judges as its SQL does. */
  readonly dialect: ViewDialect
  /** The clock of the write: a relative date in a watched view reads as of it. */
  readonly clock: RelativeDateClock
  /**
   * The rows with the linked ids of their many-to-many fields, once read. Until
   * then a watched view comparing such a field may match, and is judged after.
   */
  readonly linkRows?: Pick<RecordConditionRows, 'record' | 'previousRecord'>
}

/**
 * What a trigger's `condition` reads: the rows with their user and
 * relationship fields expanded — the shape a step reads — taken BEFORE the
 * admin-only fields are removed. A condition publishes nothing and is never
 * stored, so it may name any field, as `watchFields` may.
 */
export interface RecordConditionRows {
  readonly record: Readonly<Record<string, unknown>>
  readonly previousRecord: Readonly<Record<string, unknown>> | undefined
  readonly templates: TemplateRenderer
}

/** An automation the event starts, with the record entry that starts it. */
export interface RecordMatch {
  readonly automation: NonNullable<App['automations']>[number]
  readonly trigger: TriggerOfType<'record'>
}

/** A record trigger's condition that was not judged, so the trigger did not fire: where, and why. */
export interface UnjudgedTriggerCondition {
  readonly automation: string
  readonly condition: number
  readonly reason: PatternNotJudged
}

/** The automations an event starts, and the trigger conditions it could not judge. */
export interface RecordEventMatches {
  readonly matches: readonly RecordMatch[]
  readonly unjudged: readonly UnjudgedTriggerCondition[]
}

/**
 * Whether any enabled automation has a record entry the event can start, its
 * `condition` aside: the (tableName, event) tuple and, for an update,
 * `watchFields`. Answered on the event alone, so a table nothing watches costs
 * no expansion of its rows. A view watched for entries that compares a
 * many-to-many field may match: its links are read with the expansion.
 */
export const anyRecordEntryMayMatch = (input: RecordEventMatchInput): boolean =>
  (input.app.automations ?? []).some(
    (automation) =>
      isAutomationOperationallyEnabled(automation, input.pausedNames) &&
      firstMatchingTrigger(automation, 'record', (entry) => recordEntryGatesPass(entry, input)) !==
        undefined
  )

/**
 * The record-triggered automations the event starts, each with the record
 * entry it matched: the (tableName, event) tuple AND, for `update` events, the
 * `watchFields` gate, then the `condition` read on `conditionRows`. An
 * automation starts once per event, under the first of its record entries that
 * matches. Automations that are OFF — config-disabled OR operationally paused —
 * are excluded, so an operator can stop a misbehaving workflow without editing
 * config. A condition holding a `matches` pattern that could not be judged
 * counts as false, and is listed under `unjudged` for the caller to report.
 */
export const judgeRecordAutomations = (
  input: RecordEventMatchInput,
  conditionRows: RecordConditionRows
): RecordEventMatches => {
  const judgedInput = { ...input, linkRows: conditionRows }
  const each = (input.app.automations ?? []).map((automation): RecordEventMatches => {
    if (!isAutomationOperationallyEnabled(automation, input.pausedNames)) {
      return { matches: [], unjudged: [] }
    }
    const read = triggersOfType(automation, 'record')
      .filter((entry) => recordEntryGatesPass(entry, judgedInput))
      .reduce<{ readonly trigger?: TriggerOfType<'record'>; readonly unjudged: GroupUnjudged }>(
        (state, entry) => {
          if (state.trigger !== undefined) return state
          const judged = conditionJudgement(entry, conditionRows)
          return {
            ...(judged.passed ? { trigger: entry } : {}),
            unjudged: [...state.unjudged, ...judged.unjudged],
          }
        },
        { unjudged: [] }
      )
    return {
      matches: read.trigger === undefined ? [] : [{ automation, trigger: read.trigger }],
      unjudged: read.unjudged.map(({ condition, reason }) => ({
        automation: automation.name,
        condition,
        reason,
      })),
    }
  })
  return {
    matches: each.flatMap((one) => one.matches),
    unjudged: each.flatMap((one) => one.unjudged),
  }
}

/** A row, or one that was not read. */
type MaybeRow = Readonly<Record<string, unknown>> | undefined

/**
 * One row as a watched view judges it: its values typed as the records API
 * types them, and the linked ids of `linkFields` read off `links`. `undefined`
 * for a row, or for links, that could not be read: they are not "no link".
 */
const judgedRow =
  (
    { app, tableName }: Pick<RecordEventMatchInput, 'app' | 'tableName'>,
    linkFields: readonly string[]
  ) =>
  (row: MaybeRow, links: MaybeRow): MaybeRow => {
    const linkLists = linkFields.map((field) => [field, links?.[field]] as const)
    if (row === undefined || !linkLists.every(([, ids]) => Array.isArray(ids))) return undefined
    return {
      ...row,
      ...(transformRecord(row, { app, tableName }).fields as Readonly<Record<string, unknown>>),
      ...Object.fromEntries(linkLists),
    }
  }

/**
 * Whether the write brought the record into the view an `enter` entry
 * watches: the view's filter judged in memory on the stored row after the
 * write and before it, as the system (no reader, no row rule, no field
 * permission), each read through the records API's own typing first. A view
 * comparing a many-to-many field is judged on the linked ids, so it answers
 * "may match" until `linkRows` carries them.
 */
const enteredWatchedView = (
  trigger: TriggerOfType<'record'>,
  input: RecordEventMatchInput
): boolean => {
  if (trigger.view === undefined || !trigger.events.includes('enter')) return false
  const table = findTableByName(input.app.tables, input.tableName)
  const view = table?.views?.find((candidate) => String(candidate.id) === String(trigger.view))
  if (table === undefined || view === undefined) return false
  // `$today` and `$now-1h` read as of the write, as the view would list the record then.
  const read = storedLinksAsLists(viewFiltersForReader(view.filters, undefined, input.clock, table))
  return enteredFilteredRows(read, table.fields, input)
}

/** {@link enteredWatchedView} on the view's filter, read for the write and over linked ids. */
const enteredFilteredRows = (
  { filter: filters, linkFields }: ReturnType<typeof storedLinksAsLists>,
  fields: ViewFields,
  input: RecordEventMatchInput
): boolean => {
  const { event, dialect, linkRows } = input
  if (linkFields.length > 0 && linkRows === undefined) return event !== 'delete'
  const judged = judgedRow(input, linkFields)
  const after = judged(input.record, linkRows?.record)
  const before = judged(input.previousRecord, linkRows?.previousRecord)
  return after !== undefined && enteredView({ filters, event, after, before, fields, dialect })
}

/** Whether one record entry's table, event (or view entry) and `watchFields` gates pass. */
const recordEntryGatesPass = (
  trigger: TriggerOfType<'record'>,
  input: RecordEventMatchInput
): boolean => {
  const { app, tableName, event, record, previousRecord } = input
  if (trigger.table !== tableName) return false
  if (!trigger.events.includes(event) && !enteredWatchedView(trigger, input)) return false
  // watchFields narrows update events to specific columns. Create/delete
  // ignore watchFields per the schema convention (the column "doesn't
  // exist before/after" semantics are undefined). Read on the rows as written,
  // before any expansion.
  return (
    event !== 'update' ||
    trigger.watchFields === undefined ||
    watchFieldsChanged({ app, tableName, watchFields: trigger.watchFields, record, previousRecord })
  )
}

/**
 * Whether one record entry's `condition` passes. Evaluated against a context
 * exposing the expanded record at both `record.X` and `trigger.data.record.X`
 * so spec authors can pick the more readable variant — and, on an update, the
 * row before it at `trigger.data.previousRecord.X`, so a condition can name a
 * transition rather than a state.
 */
const conditionJudgement = (
  trigger: TriggerOfType<'record'>,
  rows: RecordConditionRows
): GroupJudgement =>
  trigger.condition === undefined
    ? { passed: true, unjudged: [] }
    : judgeRecordTriggerCondition(
        rows.templates,
        trigger.condition,
        rows.record,
        rows.previousRecord
      )
