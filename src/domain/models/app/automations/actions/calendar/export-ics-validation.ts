/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rules a `calendar/exportIcs` step's written-out values must satisfy:
 * a `status` is `confirmed`, `tentative` or `cancelled` (in any case), a
 * `recurrence` is a rule the engine's reader reads, and `exdates` come with a
 * `recurrence`, since skipped occurrences of an event that does not repeat
 * mean nothing. A value a template fills in is checked when the step runs.
 *
 * Reads the automations structurally, so it depends on no other property of
 * the app.
 */

import { parseRecurrenceRule } from '@/domain/kernel/format/icalendar-rrule'

type LooseAction = Readonly<Record<string, unknown>>

interface AppForExportIcsValidation {
  readonly automations?: ReadonlyArray<{
    readonly name: string
    readonly actions?: ReadonlyArray<unknown>
  }>
}

const STATUSES: ReadonlySet<string> = new Set(['confirmed', 'tentative', 'cancelled'])

const asActions = (value: unknown): readonly LooseAction[] =>
  Array.isArray(value)
    ? (value.filter((item) => item !== null && typeof item === 'object') as LooseAction[])
    : []

const propsOf = (action: LooseAction): Readonly<Record<string, unknown>> => {
  const { props } = action
  return props !== null && typeof props === 'object'
    ? (props as Readonly<Record<string, unknown>>)
    : {}
}

/** Every step, nested ones included: a loop's actions and a path's branches. */
const flattenSteps = (actions: readonly LooseAction[]): readonly LooseAction[] =>
  actions.flatMap((action) => {
    const props = propsOf(action)
    const branches = asActions(props['paths']).flatMap((path) => asActions(path['actions']))
    return [
      action,
      ...flattenSteps(asActions(action['actions'])),
      ...flattenSteps(asActions(props['actions'])),
      ...flattenSteps(branches),
    ]
  })

const isExportIcs = (action: LooseAction): boolean =>
  action['type'] === 'calendar' && action['operator'] === 'exportIcs'

/** A value the configuration wrote out: a non-empty string no template or variable fills in. */
const writtenOut = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' && !/\{\{|\$[A-Za-z_]/.test(value)
    ? value.trim()
    : undefined

/** Whether the step states a repeat rule, written out or filled in. */
const repeats = (props: Readonly<Record<string, unknown>>): boolean =>
  typeof props['recurrence'] === 'string' && props['recurrence'].trim() !== ''

/** The problem with one step, or `undefined`. */
const stepIssue = (props: Readonly<Record<string, unknown>>): string | undefined => {
  const status = writtenOut(props['status'])
  if (status !== undefined && !STATUSES.has(status.toLowerCase())) {
    return `has status '${status}', which is not confirmed, tentative or cancelled`
  }
  const rule = writtenOut(props['recurrence'])
  if (rule !== undefined && parseRecurrenceRule(rule) === undefined) {
    return `has recurrence '${rule}', which is not an iCalendar rule the engine reads (RRULE, e.g. FREQ=WEEKLY;BYDAY=FR)`
  }
  const { exdates } = props
  return Array.isArray(exdates) && exdates.length > 0 && !repeats(props)
    ? 'lists exdates without a recurrence: add the rule or remove the dates'
    : undefined
}

/**
 * Validate every `calendar/exportIcs` step's written-out status, repeat rule
 * and skipped dates.
 *
 * @returns `true`, or an error naming the first automation and step at fault.
 */
export const validateAllCalendarExports = (app: AppForExportIcsValidation): string | true => {
  const error = (app.automations ?? [])
    .flatMap((automation) =>
      flattenSteps(asActions(automation.actions))
        .filter(isExportIcs)
        .flatMap((action) => {
          const issue = stepIssue(propsOf(action))
          return issue === undefined
            ? []
            : [
                `Automation '${automation.name}' calendar action '${String(action['name'] ?? '?')}' ${issue}`,
              ]
        })
    )
    .at(0)
  return error ?? true
}
