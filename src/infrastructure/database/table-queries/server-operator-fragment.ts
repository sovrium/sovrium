/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  LIST_MEMBER_OPERATOR,
  LIST_NON_MEMBER_OPERATOR,
} from '@/domain/kernel/matching/held-values'
import { likePatternOf } from '@/domain/kernel/sql/like-pattern'
import { LIKE_ESCAPE_CHARACTER } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  isLinkedRecordsValue,
  LINKED_RECORDS_OPERATOR,
} from '@/domain/models/app/tables/linked-records-filter-service'
import {
  isPageSearchValue,
  PAGE_SEARCH_OPERATOR,
  type PageSearchValue,
} from '@/domain/models/app/tables/page-search-service'
import {
  isNotLoggedCreatorValue,
  NOT_LOGGED_CREATOR_OPERATOR,
} from '@/domain/models/app/tables/read-state-service'
import {
  isRelatedTextValue,
  RELATED_TEXT_OPERATOR,
} from '@/domain/models/app/tables/related-text-filter-service'
import { escapeSqlString } from '../sql/sql-utils'
import { linkedRecordsFragment } from './linked-records-fragment'
import { notLoggedCreatorFragment } from './logged-creator-fragment'
import { relatedTextFragment } from './related-text-fragment'
import type { TenantDialect } from './statement/tenant-relation'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * The operators only the server writes into a filter, after rewriting a
 * caller's condition: a text match against a linked record's display field,
 * and membership in a list column (several people, a multi-select). A caller
 * cannot send either — the records API vocabulary refuses them — so each is
 * compiled here, apart from the operators a caller names. The unread count writes a third: a row not created
 * by its reader, as the activity log records it. A page search writes a fourth:
 * a term held by one of the fields its reader may read.
 */

/**
 * The rest of the SQLite `FROM` clause opened by `(SELECT <the list column>`:
 * the column read once, under the name `held`, and its entries as `e`. The
 * column is named in a query of its own because `json_each` has columns too
 * (`key`, `value`, `type`, `parent`, `path`…): beside it, a field with one of
 * those names would read the function's column instead of the record's. A text
 * that is no JSON list, as a single-select leaves behind when it becomes a
 * multi-select, is read as the one value it is; an empty text holds none
 * (`heldValuesOf`, the same reading of one record).
 */
const SQLITE_LIST_ENTRIES = ` AS held) AS l, json_each(CASE WHEN l.held = '' THEN '[]' WHEN NOT json_valid(l.held) THEN json_array(l.held) WHEN json_type(l.held) = 'array' THEN l.held ELSE json_array(l.held) END) AS e`

/** The entries of a SQLite list `column`, as a `FROM` clause: `e.key` its position, `e.value` its value. */
export const sqliteListEntries = (
  column: Readonly<ReturnType<typeof sql.identifier>>
): Readonly<SQL> =>
  // sql-literal: keyword -- a fixed clause of this module, no caller value
  sql`(SELECT ${column}${sql.raw(SQLITE_LIST_ENTRIES)}`

/**
 * "The list column holds `value`" on `dialect`: membership in a `text[]` on
 * PostgreSQL, in a JSON array on SQLite. The value is bound; an empty or
 * absent list matches nothing.
 */
export const listMemberFragmentOn = (
  dialect: DatabaseDialect,
  column: Readonly<ReturnType<typeof sql.identifier>>,
  value: unknown
): Readonly<SQL> => {
  const member = String(value)
  return dialect === 'sqlite'
    ? sql`EXISTS (SELECT 1 FROM ${sqliteListEntries(column)} WHERE CAST(e.value AS TEXT) = ${member})`
    : sql`(${member} = ANY(${column}))`
}

/**
 * {@link listMemberFragmentOn} spelled as text: for a view definition, where
 * nothing can be bound, and for a statement binding its own values. The same
 * membership test, with `member` an already escaped SQL string literal or a
 * bound value's placeholder, and `column` an already quoted column expression.
 * Both spellings sit here so the rule is stated once, side by side.
 */
export const listMemberCondition = (
  dialect: DatabaseDialect,
  column: string,
  member: string
): string =>
  dialect === 'sqlite'
    ? `EXISTS (SELECT 1 FROM (SELECT ${column}${SQLITE_LIST_ENTRIES} WHERE CAST(e.value AS TEXT) = ${member})`
    : `(${member} = ANY(${column}))`

/** Whether a condition was rewritten into a list membership test. */
const isListOperator = (operator: string): boolean =>
  operator === LIST_MEMBER_OPERATOR || operator === LIST_NON_MEMBER_OPERATOR

/** The members a list condition compares: one value, or each entry of a list. */
const membersOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

/**
 * "The list column holds something", the same text on both engines: an empty
 * list reads `[]` on SQLite and `{}` on PostgreSQL. The bound and the stored
 * spelling, as `isNotEmpty` spells it (`filter-operators.ts`).
 */
const holdsSomething = (column: Readonly<ReturnType<typeof sql.identifier>>): Readonly<SQL> =>
  sql`(${column} IS NOT NULL AND CAST(${column} AS TEXT) NOT IN ('', '[]', '{}'))`

const holdsSomethingDdl = (column: string): string =>
  `(${column} IS NOT NULL AND CAST(${column} AS TEXT) NOT IN ('', '[]', '{}'))`

/**
 * "The list column holds one of the members" ({@link listMemberFragmentOn} for
 * each), or, `negated`, "holds something and none of them". Compared with no
 * member at all, the first keeps no row and the second every list holding
 * something.
 */
const listConditionFragment = (
  dialect: DatabaseDialect,
  field: string,
  value: unknown,
  negated: boolean
): Readonly<SQL> => {
  const column = sql.identifier(field)
  const tests = membersOf(value).map((member) => listMemberFragmentOn(dialect, column, member))
  if (tests.length === 0) return negated ? holdsSomething(column) : sql`(1 = 0)`
  const either = sql.join(tests, sql` OR `)
  const holdsOne = tests.length === 1 ? either : sql`(${either})`
  return negated ? sql`(${holdsSomething(column)} AND ${holdsOne} IS NOT TRUE)` : holdsOne
}

/** {@link listConditionFragment} spelled for a view definition, where nothing can be bound. */
const listConditionDdl = (
  dialect: DatabaseDialect,
  column: string,
  value: unknown,
  negated: boolean
): string => {
  const tests = membersOf(value).map((member) =>
    // sql-literal: ddl -- a view definition is stored, so its configured value cannot be bound
    listMemberCondition(dialect, column, `'${escapeSqlString(String(member))}'`)
  )
  if (tests.length === 0) return negated ? holdsSomethingDdl(column) : '(1 = 0)'
  const holdsOne = tests.length === 1 ? tests.join('') : `(${tests.join(' OR ')})`
  return negated ? `(${holdsSomethingDdl(column)} AND ${holdsOne} IS NOT TRUE)` : holdsOne
}

/**
 * A page search: one of `search.fields` holds the term, ignoring case on both
 * engines, the term bound with its own wildcards escaped. No field matches no row.
 */
const pageSearchFragment = (search: PageSearchValue): Readonly<SQL> => {
  if (search.fields.length === 0) return sql`1 = 0`
  const pattern = likePatternOf('contains', search.term)
  // sql-literal: keyword -- the escape character is a module constant
  const escape = sql.raw(`'${LIKE_ESCAPE_CHARACTER}'`)
  const matches = search.fields.map(
    (name) =>
      sql`LOWER(${sql.identifier(sanitizeTableName(name))}) LIKE LOWER(${pattern}) ESCAPE ${escape}`
  )
  return sql`(${sql.join(matches, sql.raw(' OR '))})`
}

/** The fragment of a server-written condition on `field`, or `undefined` for any other operator. */
export const serverOperatorFragment = (
  dialect: TenantDialect,
  field: string,
  operator: string,
  value: unknown
): Readonly<SQL> | undefined => {
  if (operator === RELATED_TEXT_OPERATOR && isRelatedTextValue(value)) {
    return relatedTextFragment(dialect, field, value)
  }
  if (isListOperator(operator)) {
    return listConditionFragment(dialect.kind, field, value, operator === LIST_NON_MEMBER_OPERATOR)
  }
  if (operator === LINKED_RECORDS_OPERATOR && isLinkedRecordsValue(value)) {
    return linkedRecordsFragment(dialect, value)
  }
  if (operator === NOT_LOGGED_CREATOR_OPERATOR && isNotLoggedCreatorValue(value)) {
    return notLoggedCreatorFragment(field, value)
  }
  if (operator === PAGE_SEARCH_OPERATOR && isPageSearchValue(value)) {
    return pageSearchFragment(value)
  }
  return undefined
}

/**
 * The condition of a server-written condition on `field` in a view definition,
 * where nothing can be bound, or `undefined` for any other operator: today, a
 * condition on a list column, rewritten into membership by the filter walker.
 */
export const serverOperatorDdlCondition = (
  dialect: DatabaseDialect,
  field: string,
  operator: string,
  value: unknown
): string | undefined =>
  isListOperator(operator)
    ? listConditionDdl(dialect, field, value, operator === LIST_NON_MEMBER_OPERATOR)
    : undefined
