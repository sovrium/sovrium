/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_AUTOMATION_DISABLED_ACTIONS`: the action kinds the instance does
 * not run.
 *
 * A comma-separated list whose entries are an action `type` (`code`, every
 * code step) or a `type.operator` (`http.post`). An app declaring a listed
 * kind anywhere refuses to start. An entry naming no kind the engine knows
 * refuses to start too, so a typo never silently allows. Unset or empty,
 * nothing is disabled. Pure: the value and the known kinds are parameters.
 *
 * An entry may also name a GROUP, a closed list of kinds under one name that
 * names no operator ({@link ACTION_GROUPS}): `computer.files` is every
 * `computer` operator that reaches a folder's content ([internal ref] D2). A group
 * turns off its kinds, and a refusal names the group the operator wrote.
 */

/** The variable that lists the disabled action kinds. */
export const AUTOMATION_DISABLED_ACTIONS_VAR = 'SOVRIUM_AUTOMATION_DISABLED_ACTIONS'

/** One disabled kind: a whole `type`, or one operator of it. */
export interface DisabledActionKind {
  readonly type: string
  readonly operator: string | undefined
  /** The group the operator wrote, when the kind came from one. */
  readonly group?: string
}

/**
 * The groups an entry may name, each with the kinds it turns off. Closed: an
 * entry naming no kind and no group is refused like an unknown kind. A
 * group's operators need not all be built yet (`search`): naming the group
 * turns off what exists of it.
 */
export const ACTION_GROUPS: ReadonlyMap<string, readonly DisabledActionKind[]> = new Map([
  [
    'computer.files',
    ['list', 'read', 'write', 'move', 'copy', 'import', 'export', 'search'].map((operator) => ({
      type: 'computer',
      operator,
      group: 'computer.files',
    })),
  ],
])

type DisabledActionsReading =
  | { readonly ok: true; readonly disabled: readonly DisabledActionKind[] }
  | { readonly ok: false; readonly refusal: string }

/** Whether `entry` names a kind `known` (each `type` and its operators) holds. */
const isKnown = (
  entry: DisabledActionKind,
  known: ReadonlyMap<string, readonly string[]>
): boolean => {
  const operators = known.get(entry.type)
  if (operators === undefined) return false
  return entry.operator === undefined || operators.includes(entry.operator)
}

const toKind = (entry: string): DisabledActionKind => {
  const dot = entry.indexOf('.')
  return dot === -1
    ? { type: entry, operator: undefined }
    : { type: entry.slice(0, dot), operator: entry.slice(dot + 1) }
}

/**
 * Read `SOVRIUM_AUTOMATION_DISABLED_ACTIONS` against the action kinds the
 * engine knows: each `type` with the operators it accepts.
 */
export const parseAutomationDisabledActions = (
  raw: string | undefined,
  known: ReadonlyMap<string, readonly string[]>
): DisabledActionsReading => {
  const entries = (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  if (entries.length === 0) {
    return (raw ?? '').trim() === ''
      ? { ok: true, disabled: [] }
      : {
          ok: false,
          refusal: `${AUTOMATION_DISABLED_ACTIONS_VAR} lists no action; name action kinds such as code or http.post, or unset it.`,
        }
  }
  const unknown = entries.find(
    (entry) => !ACTION_GROUPS.has(entry) && !isKnown(toKind(entry), known)
  )
  if (unknown !== undefined) {
    return {
      ok: false,
      refusal: `${AUTOMATION_DISABLED_ACTIONS_VAR}: "${unknown}" names no action kind; write an action type such as code, or a type and its operator such as http.post.`,
    }
  }
  return {
    ok: true,
    disabled: entries.flatMap((entry) => ACTION_GROUPS.get(entry) ?? [toKind(entry)]),
  }
}

/** The disabled kind a step of `type` and `operator` falls under, or `undefined`. */
export const disabledKindOf = (
  disabled: readonly DisabledActionKind[],
  type: string,
  operator: string | undefined
): DisabledActionKind | undefined =>
  disabled.find(
    (kind) => kind.type === type && (kind.operator === undefined || kind.operator === operator)
  )

/** Whether the action `type` with `operator` is one of the disabled kinds. */
export const isActionDisabled = (
  disabled: readonly DisabledActionKind[],
  type: string,
  operator: string | undefined
): boolean => disabledKindOf(disabled, type, operator) !== undefined
