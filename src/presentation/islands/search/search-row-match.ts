/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { plainLetters } from '@/domain/kernel/matching/plain-letters'
import {
  substituteRecordVars,
  withRecordText,
} from '@/domain/models/app/pages/substitute-record-vars'
import { matchesWithinOneEdit } from '@/domain/models/app/tables/typo-search-service'
import { carriedTemplate, type ChildTemplate, type ItemTemplate } from './search-list-renderers'

/**
 * Which rows a search list keeps for a query when the browser searches the rows
 * the page shipped: those whose `searchFields` hold it, when the author named
 * them, and otherwise those whose shown text holds it — the text of the row's
 * children, or of its item template — so a list naming no field is searchable.
 */

type Row = Record<string, unknown>

/** The text a child template prints for one row. */
function templateText(template: ChildTemplate, raw: Row): string {
  const record = withRecordText(raw)
  return carriedTemplate(template, raw)
    .map((child) => {
      if (typeof child === 'string') return substituteRecordVars(child, record)
      const content =
        typeof child.content === 'string' ? substituteRecordVars(child.content, record) : ''
      const childText = child.children ? templateText(child.children, raw) : ''
      return content + ' ' + childText
    })
    .join(' ')
}

/** The text an item template prints for one row: its title, subtitle, badge and metadata. */
function itemText(template: ItemTemplate, raw: Row): string {
  const record = withRecordText(raw)
  const { title, subtitle, badge, metadata = [] } = template
  // `join` prints an absent part or value as nothing.
  const shown = substituteRecordVars([title, subtitle, badge].join(' '), record)
  return `${shown} ${metadata.map(({ field }) => record[field]).join(' ')}`
}

/** Everything a row shows, lower-cased: its children's text, else its item template's. */
function shownText(row: Row, childTemplate: ChildTemplate, itemTemplate: ItemTemplate | undefined) {
  if (childTemplate.length > 0) return templateText(childTemplate, row).toLowerCase()
  return itemTemplate === undefined ? '' : itemText(itemTemplate, row).toLowerCase()
}

export interface RowMatchInput {
  readonly searchFields: readonly string[]
  readonly childTemplate: ChildTemplate
  readonly itemTemplate?: ItemTemplate | undefined
}

/**
 * Whether `row` answers `query` (already non-empty), whatever the accents and
 * the capitals of either, as the database answers `?q=`.
 */
export function rowMatchesQuery(row: Row, query: string, input: RowMatchInput): boolean {
  const plainQuery = plainLetters(query)
  const holdsQuery = (text: string) => plainLetters(text).includes(plainQuery)
  const { searchFields, childTemplate, itemTemplate } = input
  if (searchFields.length === 0) {
    return holdsQuery(shownText(row, childTemplate, itemTemplate))
  }
  const fieldMatch = searchFields.some((field) => {
    const value = row[field]
    return value !== undefined && holdsQuery(String(value))
  })
  if (!fieldMatch) return false
  // A named field matched; a row drawn from children must also show the term,
  // so a match only in a column the row never prints is not kept.
  if (childTemplate.length === 0) return true
  return holdsQuery(templateText(childTemplate, row))
}

/**
 * Whether `row` answers `query` on a second try, one typo tolerated per word:
 * the same text {@link rowMatchesQuery} reads, asked only when no row of the
 * page matched exactly.
 */
export function rowMatchesWithinOneEdit(row: Row, query: string, input: RowMatchInput): boolean {
  const { searchFields, childTemplate, itemTemplate } = input
  if (searchFields.length === 0) {
    return matchesWithinOneEdit(shownText(row, childTemplate, itemTemplate), query)
  }
  const fieldMatch = searchFields.some((field) => {
    const value = row[field]
    return value !== undefined && matchesWithinOneEdit(String(value), query)
  })
  if (!fieldMatch || childTemplate.length === 0) return fieldMatch
  return matchesWithinOneEdit(templateText(childTemplate, row), query)
}
