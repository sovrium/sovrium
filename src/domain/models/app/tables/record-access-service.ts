/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one reader may do with ONE record: read it, change it, delete it, and
 * which of its fields she reads and may set. The operator console's
 * Permissions tab draws it for every role and for every person a scope-table
 * grant names on the record.
 *
 * Nothing here re-derives a permission. Each verdict composes the evaluators
 * the records API itself asks: the table-level grants
 * (`permission-evaluator-service`), the rows a reader's list admits
 * (`row-read-admission-service`, which also names the fields a record shows
 * her), the field write rule (`field-write-permission-service`) and the
 * row-level rules (`row-level-evaluator-service`).
 *
 * A verdict is `depends` only when the answer turns on WHO is reading and the
 * reader is a role rather than a person: a row rule naming the signed-in
 * person, a rule read through a related row, or a scope table whose rows a
 * role reads only through a grant. The row then says why in `condition`. A
 * rule comparing the record with a set value is answered against the record.
 * The answer names fields and roles, never a value.
 */

import {
  hasDeletePermissionForRoles,
  hasReadPermissionForCaller,
  hasUpdatePermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import {
  BUILT_IN_ROLE_LEVELS,
  BUILT_IN_ROLES,
  isAdminEquivalent,
} from '@/domain/models/app/auth/roles'
import {
  holdsUnresolvableCurrentUser,
  normalizeCurrentUserRef,
} from '@/domain/models/app/pages/current-user-ref'
import { isSystemField } from './field-read-filter-service'
import { forbiddenWriteFields } from './field-write-permission-service'
import { FIELD_TYPE_CATEGORIES, isReadOnlyFieldType } from './fields/field-types/catalog'
import {
  evaluateRecordAgainstPredicate,
  isPredicateGroup,
  rowRuleNamesCurrentUser,
  type ReaderFacts,
} from './row-level-evaluator-service'
import { rowLevelRuleFor } from './row-level-write-decision-service'
import { admitsRow, recordFieldsReadableBy, rowReadAdmission } from './row-read-admission-service'
import { lookupLeavesOf } from './row-rule-chain-service'
import { withHeldFields } from './row-rule-held-fields-service'
import { readStoredValues } from './stored-value-service'
import type { RowLevelWhen } from './row-level-permissions'
import type { App, Table } from '@/domain/models/app'

/** Whether a reader may perform one operation on the record. */
export type AccessVerdict = 'yes' | 'no' | 'depends'

/** What a reader may do with the record. */
export interface RecordAccessEntry {
  readonly read: AccessVerdict
  readonly update: AccessVerdict
  readonly delete: AccessVerdict
  readonly readableFields: readonly string[]
  readonly writableFields: readonly string[]
  readonly condition?: string
}

/**
 * The reader evaluated. A ROLE row names a role and no person; a GRANT row
 * names the person (`person`, her row-rule context) with the roles she holds
 * and the roles her grants give her on this record.
 */
export interface RecordAccessReader {
  /** The account role — the one the field write rule reads. */
  readonly role: string
  readonly groups: readonly string[]
  /** The roles a grant is judged on here: account role, `group:` entries, and the roles granted on it. */
  readonly effectiveRoles: readonly string[]
  /** The roles a grant gives the reader on THIS record. */
  readonly recordGrantRoles: readonly string[]
  /** The person, when the reader is one: every row rule is then answered for her. */
  readonly person?: ReaderFacts
}

type Row = Readonly<Record<string, unknown>>

/** The level a role ranks at: its declared `level`, else the built-in's, else a member's. */
const levelOf = (role: { readonly name: string; readonly level?: number }): number =>
  role.level ?? BUILT_IN_ROLE_LEVELS[role.name] ?? BUILT_IN_ROLE_LEVELS['member'] ?? 0

/**
 * Every role the app declares — the built-in three and each `auth.roles`
 * entry — highest first. Equal levels keep the built-ins first, then
 * declaration order.
 */
export const declaredRolesHighestFirst = (app: Pick<App, 'auth'>): readonly string[] => {
  const custom = (app.auth?.roles ?? []).filter(
    (role) => !(BUILT_IN_ROLES as readonly string[]).includes(role.name)
  )
  const ranked = [...BUILT_IN_ROLES.map((name) => ({ name })), ...custom].map((role, index) => ({
    name: role.name,
    level: levelOf(role),
    index,
  }))
  return ranked.toSorted((a, b) => b.level - a.level || a.index - b.index).map((role) => role.name)
}

/** The reader a ROLE row evaluates: the role alone, in no group, naming no person. */
export const roleReader = (role: string): RecordAccessReader => ({
  role,
  groups: [],
  effectiveRoles: [role],
  recordGrantRoles: [],
})

/** Both verdicts together: `no` wins, then `depends`, else `yes`. */
const both = (...verdicts: readonly AccessVerdict[]): AccessVerdict => {
  if (verdicts.includes('no')) return 'no'
  return verdicts.includes('depends') ? 'depends' : 'yes'
}

/** The context a rule naming nobody is answered in: no person, the role alone. */
const anonymousContext = (role: string): ReaderFacts => ({
  userId: '',
  email: undefined,
  role,
  isUnrestricted: false,
  assignments: new Map(),
})

/** One row rule's verdict for the reader on the record as stored. */
const ruleVerdict = (
  rule: RowLevelWhen | undefined,
  judged: Pick<Judged, 'app' | 'table' | 'row' | 'reader'>
): AccessVerdict => {
  if (rule === undefined) return 'yes'
  const { app, table, row, reader } = judged
  if (reader.person !== undefined) {
    const person = withHeldFields(reader.person, table, app)
    return evaluateRecordAgainstPredicate(row, rule, person) ? 'yes' : 'no'
  }
  // A leaf read through a related row or a link table is looked up per person.
  if (rowRuleNamesCurrentUser(rule) || lookupLeavesOf(rule, table).length > 0) return 'depends'
  const nobody = withHeldFields(anonymousContext(reader.role), table, app)
  return evaluateRecordAgainstPredicate(row, rule, nobody) ? 'yes' : 'no'
}

/** What a `$currentUser` reference names, in words; a value naming it in a spelling Sovrium does not know says so. */
const currentUserWords = (value: unknown): string | undefined => {
  if (holdsUnresolvableCurrentUser(value)) {
    return 'a value Sovrium does not recognise, under which the rule admits no row'
  }
  const ref = normalizeCurrentUserRef(value)
  if (ref === undefined) return undefined
  const { path } = ref
  if (path.kind === 'assignment') return `a record the reader is granted in ${path.tableSlug}`
  if (path.kind === 'activeAssignment') return "the reader's active scope"
  const scalar: Readonly<Record<string, string>> = {
    id: "the reader's id",
    email: "the reader's address",
    role: "the reader's role",
    isUnrestricted: 'whether the reader is unrestricted',
  }
  return scalar[path.name]
}

const OPERATOR_WORDS: Readonly<Record<string, string>> = {
  eq: 'is',
  neq: 'is not',
  in: 'is one of',
  contains: 'contains',
}

/** A row rule in words: its fields and how they are compared, never a set value. */
const ruleInWords = (when: RowLevelWhen): string => {
  if (isPredicateGroup(when)) {
    const joined = when.conditions.map(ruleInWords).join(when.logic === 'or' ? ' or ' : ' and ')
    return when.conditions.length > 1 ? `(${joined})` : joined
  }
  const value = currentUserWords(when.value) ?? 'a set value'
  return `${when.field} ${OPERATOR_WORDS[when.operator] ?? when.operator} ${value}`
}

/** The table's rule for one operation, or none for a reader who outranks every rule. */
const ruleOf = (
  table: Table,
  op: 'read' | 'write' | 'delete',
  unrestricted: boolean
): RowLevelWhen | undefined =>
  unrestricted ? undefined : rowLevelRuleFor(table.rowLevelPermissions, op)

/** Whether the table is listed in `auth.scopeTables`. */
const isScopeTable = (app: App, table: Table): boolean =>
  (app.auth?.scopeTables ?? []).includes(table.name)

interface Judged {
  readonly app: App
  readonly table: Table
  readonly row: Row
  readonly recordId: string
  readonly reader: RecordAccessReader
  readonly unrestricted: boolean
}

/**
 * Whether the reader's list of the table admits this record: every row, the
 * rows her grants on it name, or — for a role on a scope table — only a
 * person granted it (`depends`).
 */
const admissionVerdict = (judged: Judged): AccessVerdict => {
  const { app, table, recordId, reader, unrestricted } = judged
  if (unrestricted) return 'yes'
  const grants = new Map(
    reader.recordGrantRoles.length > 0 ? [[recordId, reader.recordGrantRoles]] : []
  )
  const related = { role: reader.role, groups: reader.groups, signedOut: false }
  if (admitsRow(rowReadAdmission(app, table.name, related, grants), recordId)) return 'yes'
  return reader.person === undefined && isScopeTable(app, table) ? 'depends' : 'no'
}

/** The fields the record shows the reader, under her role and each role a grant gives her. */
const readableFieldsOf = (judged: Judged): readonly string[] => {
  const { app, table, reader } = judged
  const readers = [reader.role, ...reader.recordGrantRoles].map((role) => ({
    role,
    groups: reader.groups,
    signedOut: false,
  }))
  const shown = new Set(readers.flatMap((one) => recordFieldsReadableBy(app, table.name, one)))
  return table.fields.map((field) => field.name).filter((name) => shown.has(name))
}

/** The category the catalog files a field type under, or `''` for an unknown type. */
const categoryOf = (type: string): string =>
  FIELD_TYPE_CATEGORIES.find((entry) => entry.types.includes(type))?.category ?? ''

/**
 * The fields the reader may set: neither computed nor stamped by the
 * platform, nor a system column, and allowed by the field write rule for her
 * account role — the role every write door judges a field on.
 */
const writableFieldsOf = (judged: Judged): readonly string[] => {
  const { app, table, reader } = judged
  const settable = table.fields.filter(
    (field) =>
      !isSystemField(field.name) && !isReadOnlyFieldType(field.type, categoryOf(field.type))
  )
  const proposed = Object.fromEntries(settable.map((field) => [field.name, true]))
  const refused = new Set(forbiddenWriteFields(app, table.name, reader, proposed))
  return settable.map((field) => field.name).filter((name) => !refused.has(name))
}

/** The sentences a `depends` verdict rests on, one per operation that depends. */
const conditionOf = (
  judged: Judged,
  verdicts: {
    readonly read: AccessVerdict
    readonly update: AccessVerdict
    readonly delete: AccessVerdict
  },
  causes: { readonly admission: AccessVerdict }
): string | undefined => {
  const { table, unrestricted } = judged
  const readRule = ruleOf(table, 'read', unrestricted)
  const sentence = (lead: string, rule: RowLevelWhen | undefined): readonly string[] =>
    rule !== undefined && ruleVerdict(rule, judged) === 'depends'
      ? [`${lead} only when ${ruleInWords(rule)}.`]
      : []
  const parts = [
    ...(verdicts.read === 'depends' && causes.admission === 'depends'
      ? ['Read only by a person granted this record.']
      : []),
    ...(verdicts.read === 'depends' ? sentence('Read', readRule) : []),
    ...(verdicts.update === 'depends'
      ? sentence('Changed', ruleOf(table, 'write', unrestricted))
      : []),
    ...(verdicts.delete === 'depends'
      ? sentence('Deleted', ruleOf(table, 'delete', unrestricted))
      : []),
  ]
  return parts.length === 0 ? undefined : parts.join(' ')
}

/**
 * What `reader` may do with the record `row` of `table` — see the module note.
 * `row` is the record as stored (its columns, by name).
 */
export const evaluateRecordAccess = (
  app: App,
  table: Table,
  record: { readonly id: string; readonly row: Row },
  reader: RecordAccessReader
): RecordAccessEntry => {
  const unrestricted = isAdminEquivalent(reader.role, app)
  const row = readStoredValues(table, record.row)
  const judged: Judged = { app, table, row, recordId: record.id, reader, unrestricted }
  const { effectiveRoles } = reader
  const tableRead = hasReadPermissionForCaller(table, { effectiveRoles, signedOut: false }, app)
  const admission = tableRead ? admissionVerdict(judged) : 'no'
  const read = tableRead
    ? both(admission, ruleVerdict(ruleOf(table, 'read', unrestricted), judged))
    : 'no'
  const update = hasUpdatePermissionForRoles(table, effectiveRoles, app)
    ? both(read, ruleVerdict(ruleOf(table, 'write', unrestricted), judged))
    : 'no'
  const deletion = hasDeletePermissionForRoles(table, effectiveRoles, app)
    ? both(read, ruleVerdict(ruleOf(table, 'delete', unrestricted), judged))
    : 'no'
  const verdicts = { read, update, delete: deletion }
  const condition = conditionOf(judged, verdicts, { admission })
  return {
    ...verdicts,
    readableFields: read === 'no' ? [] : readableFieldsOf(judged),
    writableFields: update === 'no' ? [] : writableFieldsOf(judged),
    ...(condition === undefined ? {} : { condition }),
  }
}
