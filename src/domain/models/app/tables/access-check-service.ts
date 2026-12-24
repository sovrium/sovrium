/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one person may do with one kind of thing, in plain words.
 *
 * The verdicts are never decided here: they are the answer of the table
 * permissions use-case (the one behind `GET /api/tables/{table}/permissions`),
 * handed in as `granted`. This module only names them for a reader — the
 * details hidden or read-only, by the label the app shows — and quotes the
 * rules the configuration declares, so `because` never states a rule the code
 * does not apply.
 */

import type { AccessCheckTable } from '@/domain/models/api/tables/access-check'

/** The four operations a person is answered about, and the verb each is said with. */
const OPERATION_VERBS = {
  read: 'read',
  create: 'add',
  update: 'change',
  delete: 'delete',
} as const

type Operation = keyof typeof OPERATION_VERBS

const OPERATIONS = Object.keys(OPERATION_VERBS) as readonly Operation[]

/** What the permissions use-case answers for a caller it admits; `undefined` when it says not found. */
export interface GrantedAccess {
  readonly table: Readonly<Record<Operation, boolean>>
  readonly fields: Readonly<Record<string, { readonly read: boolean; readonly write: boolean }>>
}

/** One detail of the kind of thing: its stored name and the label the app shows. */
export interface CheckedDetail {
  readonly name: string
  readonly display: string
}

/** One field rule as the configuration writes it. */
export interface CheckedFieldRule {
  readonly field: string
  readonly read?: unknown
  readonly write?: unknown
}

/** Everything needed to say what one person may do with one kind of thing. */
export interface CheckedTableInput {
  /** The kind of thing, as the app shows several of them. */
  readonly display: string
  readonly details: readonly CheckedDetail[]
  /** The table's rules after `inherit` and `override` are resolved; `undefined` when it declares none. */
  readonly rules: Readonly<Record<string, unknown>> | undefined
  /** The use-case's answer, `undefined` when it answered not found. */
  readonly granted: GrantedAccess | undefined
  /** The row rule that narrows which records this person sees, in words; absent when none does. */
  readonly someRecords?: string | undefined
  /** The app has no sign-in: everyone is a visitor and sees only what is open to everyone. */
  readonly noSignIn: boolean
}

/** "a, b and c" (or "a, b or c"). */
export const wordList = (items: readonly string[], joiner: 'and' | 'or' = 'and'): string =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} ${joiner} ${items[items.length - 1] ?? ''}`

/** A role entry as a reader says it: `group:crew` is "the crew group". */
const roleWords = (entry: string): string =>
  entry.startsWith('group:') ? `the ${entry.slice('group:'.length)} group` : entry

/**
 * One rule as the configuration declares it, in plain words: "only admin may
 * read Salary". `undefined` for a value that is not a rule (absent, or a shape
 * the words cannot say), so nothing is invented.
 */
export const ruleWords = (value: unknown, verb: string, thing: string): string | undefined => {
  if (value === 'all') return `anyone may ${verb} ${thing}`
  if (value === 'authenticated') return `every signed-in person may ${verb} ${thing}`
  if (!Array.isArray(value)) return undefined
  const roles = value.filter((entry): entry is string => typeof entry === 'string')
  return roles.length === 0
    ? `nobody may ${verb} ${thing}`
    : `only ${wordList(roles.map(roleWords))} may ${verb} ${thing}`
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The field rules of a resolved rule block. */
const fieldRulesOf = (rules: CheckedTableInput['rules']): readonly CheckedFieldRule[] =>
  Array.isArray(rules?.['fields'])
    ? (rules['fields'] as readonly unknown[]).flatMap((rule) =>
        isRecord(rule) && typeof rule['field'] === 'string'
          ? [{ field: rule['field'], read: rule['read'], write: rule['write'] }]
          : []
      )
    : []

/** The table rules the configuration declares, one line each, in operation order. */
const tableRuleLines = (input: CheckedTableInput, operations: readonly Operation[]) =>
  operations.flatMap((operation) => {
    const words = ruleWords(input.rules?.[operation], OPERATION_VERBS[operation], input.display)
    return words === undefined ? [] : [words]
  })

/** The field rule behind each detail named, for one side of it (`read` or `write`). */
const fieldRuleLines = (
  input: CheckedTableInput,
  details: readonly CheckedDetail[],
  side: 'read' | 'write'
): readonly string[] => {
  const rules = fieldRulesOf(input.rules)
  return details.flatMap((detail) => {
    const rule = rules.find((candidate) => candidate.field === detail.name)
    const words = ruleWords(rule?.[side], side === 'read' ? 'read' : 'change', detail.display)
    return words === undefined ? [] : [words]
  })
}

/** Why a kind of thing is hidden: its read rule, and the answer the person gets. */
const hiddenBecause = (input: CheckedTableInput): readonly string[] => {
  const readRule = tableRuleLines(input, ['read'])
  const reason =
    readRule.length > 0
      ? readRule
      : input.noSignIn
        ? [`nobody signs in to this app, and no rule opens ${input.display} to everyone`]
        : input.rules === undefined
          ? [`${input.display} declares no access rule`]
          : [`no rule names who may read ${input.display}`]
  return [...reason, `asking for ${input.display}, this person is told they are not found`]
}

/** What one person may do with one kind of thing, named for a reader. */
export const accessCheckTableOf = (input: CheckedTableInput): AccessCheckTable => {
  const { granted } = input
  if (granted === undefined)
    return {
      name: input.display,
      hidden: true,
      read: false,
      create: false,
      update: false,
      delete: false,
      hiddenDetails: [],
      readOnlyDetails: [],
      because: hiddenBecause(input),
    }
  const hidden = input.details.filter((detail) => !(detail.name in granted.fields))
  const readOnly = input.details.filter((detail) => granted.fields[detail.name]?.write === false)
  const declared = tableRuleLines(input, OPERATIONS)
  return {
    name: input.display,
    hidden: false,
    ...granted.table,
    ...(input.someRecords === undefined ? {} : { someRecords: input.someRecords }),
    hiddenDetails: hidden.map((detail) => detail.display),
    readOnlyDetails: readOnly.map((detail) => detail.display),
    because: [
      ...(declared.length > 0 ? declared : [`${input.display} declares no access rule`]),
      ...fieldRuleLines(input, hidden, 'read'),
      ...fieldRuleLines(input, readOnly, 'write'),
    ],
  }
}

const OPERATOR_WORDS: Readonly<Record<string, string>> = {
  eq: 'is',
  neq: 'is not',
  in: 'is one of',
  contains: 'contains',
}

/** The signed-in person's part a row rule compares with, in words. */
const currentUserWords = (path: Readonly<Record<string, unknown>>): string => {
  if (path['kind'] === 'scalar')
    return path['name'] === 'id' ? 'this person' : `this person's ${String(path['name'])}`
  if (path['kind'] === 'assignment')
    return `a record of ${String(path['tableSlug'])} this person is assigned to`
  if (path['kind'] === 'attribute') return `this person's ${String(path['name'])}`
  return 'this person'
}

/** The value side of one row-rule condition, in words. */
const valueWords = (value: unknown): string => {
  if (Array.isArray(value)) return wordList(value.map(String), 'or')
  if (isRecord(value) && value['kind'] === 'currentUser' && isRecord(value['path']))
    return currentUserWords(value['path'])
  return String(value)
}

/** One condition or group of a row rule, in words; `undefined` for a shape the words cannot say. */
const conditionWords = (
  when: unknown,
  detailName: (stored: string) => string
): string | undefined => {
  if (!isRecord(when)) return undefined
  if (Array.isArray(when['conditions'])) {
    const parts = (when['conditions'] as readonly unknown[]).map((condition) =>
      conditionWords(condition, detailName)
    )
    if (parts.some((part) => part === undefined)) return undefined
    return wordList(parts as readonly string[], when['logic'] === 'or' ? 'or' : 'and')
  }
  const operator = OPERATOR_WORDS[String(when['operator'])]
  if (typeof when['field'] !== 'string' || operator === undefined) return undefined
  return `${detailName(when['field'])} ${operator} ${valueWords(when['value'])}`
}

/**
 * The row rule that narrows which records `role` sees, in words: "only the
 * records whose Owner is this person". `undefined` when the table declares no
 * row read rule, or when `role` is one its rule exempts.
 */
export const rowRuleWords = (
  rowLevelPermissions: unknown,
  details: readonly CheckedDetail[],
  role: string | undefined
): string | undefined => {
  const read = isRecord(rowLevelPermissions) ? rowLevelPermissions['read'] : undefined
  if (!isRecord(read) || read['when'] === undefined) return undefined
  const exempt = Array.isArray(read['exemptRoles']) ? (read['exemptRoles'] as unknown[]) : []
  if (role !== undefined && exempt.includes(role)) return undefined
  const detailName = (stored: string) =>
    details.find((detail) => detail.name === stored)?.display ?? stored
  const words = conditionWords(read['when'], detailName)
  return words === undefined
    ? 'only the records a row rule lets this person see'
    : `only the records whose ${words}`
}

/** The roles `--as` accepts in an app with sign-in: the built-in three, then the app's own. */
export const accessCheckRoleNames = (
  builtIn: readonly string[],
  app: Readonly<{ auth?: Readonly<{ roles?: readonly Readonly<{ name: string }>[] }> }>
): readonly string[] => [
  ...new Set([...builtIn, ...(app.auth?.roles ?? []).map((role) => role.name)]),
]
