/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { withMaskedFieldConditions } from '@/domain/models/app/tables/data-protection-service'
import { maskedFieldNamesFor } from '@/domain/models/app/tables/field-read-filter-service'
import { withLinkedRecordsConditions } from '@/domain/models/app/tables/linked-records-filter-service'
import { withRelatedTextConditions } from '@/domain/models/app/tables/related-text-filter-service'
import { withDefaultLanguageConditions } from '@/domain/models/app/tables/translatable-query-service'
import { withListMembershipConditions } from '@/domain/models/app/tables/user-list-field-service'
import { translatedFilter, withReaderLinkConditions } from './lookup-read-masks'
import type { LinkReader } from './linked-row-visibility'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  QueryFilter,
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** The reader a filter's conditions are rewritten for. */
export interface ConditionReader {
  readonly role: string
  readonly groups: readonly string[]
  /** A visitor who is not signed in. */
  readonly signedOut: boolean
}

/**
 * A filter's conditions as a records list compares them for `reader`, in the
 * records list's order: a translatable field compared by its default-language
 * value, a condition on a many-to-many field read through its link table, a
 * text condition on a link compared with the linked record's display field
 * under the related-value rule for her, `contains` on a list of people read as
 * membership, and a field she reads masked never compared with its stored text.
 *
 * The ONE place these rewrites are chained: the records list applies them to
 * the caller's own filter, and a link's selection (`link-selection-offer.ts`)
 * to the conditions it offers by, so the picker and the write check compare
 * exactly as the records list does.
 */
export const withReaderConditions = <F>(
  filter: F,
  scope: { readonly app: App; readonly tableName: string; readonly reader: ConditionReader }
): F => {
  const { app, tableName, reader } = scope
  const fields = app.tables?.find((table) => table.name === tableName)?.fields
  const masked = maskedFieldNamesFor(app, tableName, [{ role: reader.role, groups: reader.groups }])
  const translated = withDefaultLanguageConditions(filter, { app, tableName })
  const throughLinks = withLinkedRecordsConditions(translated, { app, tableName, reader })
  const relatedText = withRelatedTextConditions(throughLinks, { app, tableName, reader })
  return withMaskedFieldConditions(withListMembershipConditions(relatedText, fields), masked)
}

/**
 * The filter a records list reads `query.tableName` by for `reader`: each
 * condition on a translatable field compared on the field's default-language
 * value ({@link translatedFilter}), and each condition reaching through a link
 * held to what she may read ({@link withReaderLinkConditions}). Applied to the
 * whole merged filter (the caller's, a view's, a link's selection and the row
 * rule), after {@link withReaderConditions} rewrote the conditions the caller
 * and the selection brought.
 */
export const listFilterForReader = (
  query: { readonly app: App; readonly tableName: string; readonly filter?: QueryFilter },
  reader: LinkReader
): Effect.Effect<
  QueryFilter | undefined,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  withReaderLinkConditions(translatedFilter(query), reader).pipe(
    Effect.withSpan('tables.list-filter-for-reader')
  )
