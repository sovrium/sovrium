/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { currentUserLookalikePath } from '@/domain/models/app/current-user-mention'
import {
  CURRENT_USER_SCALAR_NAMES,
  classifyCurrentUserValue,
  parseCurrentUserRef,
} from '@/domain/models/app/pages/current-user-ref'

/**
 * Every value a config writes that names `$currentUser` in a spelling the
 * engine does not resolve: an unknown property, a space before or after,
 * another letter case, a misspelled path, a list entry included. Such a value
 * admits no row at runtime, so a table, a view, a page list or a form's choices
 * the operator meant to narrow read as empty.
 *
 * ONE collector for two verdicts, so they always name the same values:
 * `sovrium validate` refuses each one, and `sovrium start`, `sovrium build` and
 * a watch reload print each one as a warning and keep serving. Two positions
 * were not checked by earlier releases, a relationship field's
 * `selection.filter` and a page's `collection.filter`: there a value is only
 * warned about, everywhere, and will be refused in a later release
 * ({@link collectCurrentUserReferenceDeprecations}).
 *
 * Positions: a table's row rules (read, write, create, delete), a bucket's file
 * conditions (upload, download, delete), a view's `filters`, a relationship
 * field's `selection.filter`, a page's `dataSource.filter` (at any depth of its
 * components) and `collection.filter`, and a form's `optionsSource.filter`.
 * The same positions are read for values that only look like a reference
 * ({@link collectCurrentUserLookalikeWarnings}), which are warned about. A field's `default` is not a filter value
 * and is never read here. The recognition is {@link classifyCurrentUserValue},
 * the one the runtime reads.
 */

/** One value that cannot be resolved: where it stands, and the sentence that names it. */
export interface CurrentUserReferenceProblem {
  readonly where: string
  readonly value: string
  readonly message: string
}

const RULE_OPERATIONS = ['read', 'write', 'create', 'delete'] as const

const PREFIX = '$currentuser.'

const ANY_KNOWN_SPELLING =
  'one of `$currentUser.id`, `$currentUser.email`, `$currentUser.role`, `$currentUser.isUnrestricted` or `$currentUser.assignments.<table>`'

/** The known spelling a value matches once trimmed and read in any letter case, if any. */
const nearestSpelling = (value: unknown, allowActiveScope: boolean): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed.toLowerCase().startsWith(PREFIX)) return undefined
  const suffix = trimmed.slice(PREFIX.length)
  const lower = suffix.toLowerCase()
  const scalar = CURRENT_USER_SCALAR_NAMES.find((name) => name.toLowerCase() === lower)
  if (scalar !== undefined) return `$currentUser.${scalar}`
  if (allowActiveScope && lower === 'activeassignment') return '$currentUser.activeAssignment'
  if (!lower.startsWith('assignments.')) return undefined
  const candidate = `$currentUser.assignments.${suffix.slice('assignments.'.length)}`
  return parseCurrentUserRef(candidate) === undefined ? undefined : candidate
}

/**
 * One position: who it is, what it calls the comparison, whether the active
 * scope resolves there, and whether an unresolvable value there is still only
 * warned about (`warnedOnly`, a position earlier releases did not check).
 */
interface Position {
  readonly where: string
  readonly what: string
  readonly allowActiveScope: boolean
  readonly warnedOnly?: boolean
}

/** Every comparison leaf (`field` and `value`) under `node`: groups, conditions, lists. */
const leavesOf = (node: unknown): readonly Readonly<Record<string, unknown>>[] => {
  if (Array.isArray(node)) return node.flatMap(leavesOf)
  if (!isRecord(node)) return []
  if (typeof node['field'] === 'string' && 'value' in node) return [node]
  return Object.values(node).flatMap(leavesOf)
}

/** How one comparison value is judged at one position: a problem, or nothing. */
type Judge = (
  entry: unknown,
  leaf: Readonly<Record<string, unknown>>,
  position: Position
) => CurrentUserReferenceProblem | undefined

/** A value naming `$currentUser` in a spelling the engine does not resolve. */
const unresolvable: Judge = (entry, leaf, position) => {
  if (classifyCurrentUserValue(entry).kind !== 'unresolvable') return undefined
  const spelled = JSON.stringify(entry)
  const nearest = nearestSpelling(entry, position.allowActiveScope)
  const replacement = nearest === undefined ? ANY_KNOWN_SPELLING : `\`${nearest}\``
  const later =
    position.warnedOnly === true
      ? ' It admits no row. It is accepted in this release and will be refused in a later release.'
      : ''
  return {
    where: position.where,
    value: spelled,
    message: `${position.where}: the ${position.what} compares "${String(leaf['field'])}" with ${spelled}, which names $currentUser but is not a reference the engine resolves. Write ${replacement} instead.${later}`,
  }
}

/** `judge`, kept to the positions whose `warnedOnly` is `warnedOnly`. */
const onlyWhere =
  (warnedOnly: boolean, judge: Judge): Judge =>
  (entry, leaf, position) =>
    (position.warnedOnly === true) === warnedOnly ? judge(entry, leaf, position) : undefined

/** A value that only reads like the signed-in person: compared as text, warned about. */
const lookalike: Judge = (entry, leaf, position) => {
  const path = currentUserLookalikePath(entry)
  if (path === undefined) return undefined
  const spelled = JSON.stringify(entry)
  const written =
    nearestSpelling(`${PREFIX}${path}`, position.allowActiveScope) ?? `$currentUser.${path}`
  return {
    where: position.where,
    value: spelled,
    message: `${position.where}: the ${position.what} compares "${String(leaf['field'])}" with ${spelled}, which reads like the signed-in person but is compared as text. Write \`${written}\` to compare with the signed-in person.`,
  }
}

/** The verdicts of `judge` on the comparison leaves under `node`, read at one position. */
const problemsAt = (
  node: unknown,
  position: Position,
  judge: Judge
): readonly CurrentUserReferenceProblem[] =>
  leavesOf(node).flatMap((leaf) => {
    const raw = leaf['value']
    const entries: readonly unknown[] = Array.isArray(raw) ? raw : [raw]
    return entries.flatMap((entry) => {
      const problem = judge(entry, leaf, position)
      return problem === undefined ? [] : [problem]
    })
  })

const nameOf = (value: Readonly<Record<string, unknown>>, key: string): string => {
  const name = value[key]
  return typeof name === 'string' || typeof name === 'number' ? String(name) : '?'
}

/** Every `<key>.filter` under `node`, at any depth. */
const filtersUnder = (node: unknown, key: string): readonly unknown[] => {
  if (Array.isArray(node)) return node.flatMap((child) => filtersUnder(child, key))
  if (!isRecord(node)) return []
  const holder = node[key]
  const own = isRecord(holder) && 'filter' in holder ? [holder['filter']] : []
  return [...own, ...Object.values(node).flatMap((child) => filtersUnder(child, key))]
}

/** A table's row rules, then its views' filters, then its relationship fields' selection filters. */
const tableProblems =
  (judge: Judge) =>
  (table: unknown): readonly CurrentUserReferenceProblem[] => {
    if (!isRecord(table)) return []
    const name = nameOf(table, 'name')
    const rules = isRecord(table['rowLevelPermissions']) ? table['rowLevelPermissions'] : {}
    const ruleProblems = RULE_OPERATIONS.flatMap((operation) => {
      const rule = rules[operation]
      return isRecord(rule)
        ? problemsAt(
            rule['when'],
            { where: `table "${name}"`, what: `${operation} row rule`, allowActiveScope: false },
            judge
          )
        : []
    })
    const views: readonly unknown[] = Array.isArray(table['views']) ? table['views'] : []
    const viewProblems = views.flatMap((view) =>
      isRecord(view)
        ? problemsAt(
            view['filters'],
            {
              where: `table "${name}" view "${nameOf(view, 'id')}"`,
              what: 'filter',
              allowActiveScope: false,
            },
            judge
          )
        : []
    )
    const fields: readonly unknown[] = Array.isArray(table['fields']) ? table['fields'] : []
    const selectionProblems = fields.flatMap((field) =>
      isRecord(field) && isRecord(field['selection'])
        ? problemsAt(
            field['selection']['filter'],
            {
              where: `table "${name}" field "${nameOf(field, 'name')}"`,
              what: 'selection filter',
              allowActiveScope: false,
              warnedOnly: true,
            },
            judge
          )
        : []
    )
    return [...ruleProblems, ...viewProblems, ...selectionProblems]
  }

const FILE_RULE_ACTIONS = ['upload', 'download', 'delete'] as const

/** A bucket's file conditions, which are written in the row-rule language. */
const bucketProblems =
  (judge: Judge) =>
  (bucket: unknown): readonly CurrentUserReferenceProblem[] => {
    if (!isRecord(bucket)) return []
    const permissions = isRecord(bucket['permissions']) ? bucket['permissions'] : {}
    const rules = isRecord(permissions['fileRules']) ? permissions['fileRules'] : {}
    return FILE_RULE_ACTIONS.flatMap((action) => {
      const rule = rules[action]
      return isRecord(rule)
        ? problemsAt(
            rule['when'],
            {
              where: `bucket "${nameOf(bucket, 'name')}"`,
              what: `${action} file condition`,
              allowActiveScope: false,
            },
            judge
          )
        : []
    })
  }

const listOf = (config: Readonly<Record<string, unknown>>, key: string): readonly unknown[] => {
  const list = config[key]
  return Array.isArray(list) ? list : []
}

/** The problems of each entry of a top-level list, under the filters `key` holds. */
const filterProblems = (
  entries: readonly unknown[],
  at: { readonly key: string; readonly label: string } & Omit<Position, 'where'>,
  judge: Judge
): readonly CurrentUserReferenceProblem[] =>
  entries.flatMap((entry) =>
    isRecord(entry)
      ? filtersUnder(entry, at.key).flatMap((filter) =>
          problemsAt(
            filter,
            {
              where: `${at.label} "${nameOf(entry, 'name')}"`,
              what: at.what,
              allowActiveScope: at.allowActiveScope,
              ...(at.warnedOnly === true && { warnedOnly: true }),
            },
            judge
          )
        )
      : []
  )

/** Every position, in declaration order, judged by `judge`. */
const collectWith = (config: unknown, judge: Judge): readonly CurrentUserReferenceProblem[] => {
  if (!isRecord(config)) return []
  const pages = listOf(config, 'pages')
  return [
    ...listOf(config, 'tables').flatMap(tableProblems(judge)),
    ...listOf(config, 'buckets').flatMap(bucketProblems(judge)),
    ...filterProblems(
      pages,
      { key: 'dataSource', label: 'page', what: 'data-source filter', allowActiveScope: true },
      judge
    ),
    ...filterProblems(
      pages,
      {
        key: 'collection',
        label: 'page',
        what: 'collection filter',
        allowActiveScope: true,
        warnedOnly: true,
      },
      judge
    ),
    ...filterProblems(
      listOf(config, 'forms'),
      { key: 'optionsSource', label: 'form', what: 'choice filter', allowActiveScope: false },
      judge
    ),
  ]
}

/**
 * Every value of a raw config that names `$currentUser` but cannot be resolved,
 * at the positions `sovrium validate` refuses, in declaration order: tables
 * (row rules, views), buckets (file conditions), pages (data sources), forms.
 *
 * @param config - The config as parsed, before it is decoded
 * @returns One problem per such value, a list entry counting on its own
 */
export const collectCurrentUserReferenceProblems = (
  config: unknown
): readonly CurrentUserReferenceProblem[] => collectWith(config, onlyWhere(false, unresolvable))

/**
 * Every value of a raw config that names `$currentUser` but cannot be resolved,
 * at the two positions earlier releases did not check: a relationship field's
 * `selection.filter` and a page's `collection.filter`. Warned about by every
 * command, never refused in this release; each message says it will be
 * refused in a later one.
 *
 * @param config - The config as parsed, before it is decoded
 * @returns One warning per such value
 */
export const collectCurrentUserReferenceDeprecations = (
  config: unknown
): readonly CurrentUserReferenceProblem[] => collectWith(config, onlyWhere(true, unresolvable))

/**
 * Every value of a raw config, at the same positions, that reads like the
 * signed-in person but is not a `$currentUser` reference
 * (`{{currentUser.email}}`, `${currentUser.email}`, `currentUser.email`,
 * `$curentUser.email`…), so the engine compares it as text. Warned about,
 * never refused: such a value is a valid literal.
 *
 * @param config - The config as parsed, before it is decoded
 * @returns One warning per such value
 */
export const collectCurrentUserLookalikeWarnings = (
  config: unknown
): readonly CurrentUserReferenceProblem[] => collectWith(config, lookalike)
