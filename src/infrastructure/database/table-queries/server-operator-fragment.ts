/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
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
import { LIST_MEMBER_OPERATOR } from '@/domain/models/app/tables/user-list-field-service'
import { escapeSqlString } from '../sql/sql-utils'
import { linkedRecordsFragment } from './linked-records-fragment'
import { notLoggedCreatorFragment } from './logged-creator-fragment'
import { relatedTextFragment } from './related-text-fragment'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * The operators only the server writes into a filter, after rewriting a
 * caller's condition: a text match against a linked record's display field,
 * and membership in a list of people. A caller cannot send either — the records
 * API vocabulary refuses them — so each is compiled here, apart from the
 * operators a caller names. The unread count writes a third: a row not created
 * by its reader, as the activity log records it. A page search writes a fourth:
 * a term held by one of the fields its reader may read.
 */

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
    ? sql`(json_valid(${column}) AND EXISTS (SELECT 1 FROM json_each(${column}) WHERE json_each.value = ${member}))`
    : sql`(${member} = ANY(${column}))`
}

/**
 * {@link listMemberFragmentOn} spelled for a view definition, where nothing can
 * be bound: the same membership test, with `quotedMember` an already escaped
 * SQL string literal and `column` an already quoted column expression. Both
 * spellings sit here so the rule is stated once, side by side.
 */
const listMemberDdlCondition = (
  dialect: DatabaseDialect,
  column: string,
  quotedMember: string
): string =>
  dialect === 'sqlite'
    ? `(json_valid(${column}) AND EXISTS (SELECT 1 FROM json_each(${column}) WHERE json_each.value = ${quotedMember}))`
    : `(${quotedMember} = ANY(${column}))`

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
  dialect: DatabaseDialect,
  field: string,
  operator: string,
  value: unknown
): Readonly<SQL> | undefined => {
  if (operator === RELATED_TEXT_OPERATOR && isRelatedTextValue(value)) {
    return relatedTextFragment(field, value)
  }
  if (operator === LIST_MEMBER_OPERATOR) {
    return listMemberFragmentOn(dialect, sql.identifier(field), value)
  }
  if (operator === LINKED_RECORDS_OPERATOR && isLinkedRecordsValue(value)) {
    return linkedRecordsFragment(value)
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
 * where nothing can be bound, or `undefined` for any other operator: today,
 * `contains` on a list of people, rewritten into membership by the filter walker.
 */
export const serverOperatorDdlCondition = (
  dialect: DatabaseDialect,
  field: string,
  operator: string,
  value: unknown
): string | undefined => {
  if (operator !== LIST_MEMBER_OPERATOR) return undefined
  // sql-literal: ddl -- a view definition is stored, so its configured value cannot be bound
  return listMemberDdlCondition(dialect, field, `'${escapeSqlString(String(value))}'`)
}
