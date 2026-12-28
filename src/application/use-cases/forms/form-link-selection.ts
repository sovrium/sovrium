/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A hosted form's link question whose column declares a `selection`: the
 * form's choices, and the links it accepts, are the rows its option source
 * offers (its `optionsSource`, else the related table's live rows, under the
 * related table's row rule for the respondent) that the selection also holds.
 *
 * The selection is read with the form's authority, as its option source is:
 * the view as its filters and sort list records (its own read grant is not
 * consulted), the selection's filter, and `$currentUser` resolved for the
 * respondent, her own role included, never the form's. The conditions come from
 * the ONE function the records API asks (`offeredConditionsFor`), so a form
 * offers what a write of the link would accept from her.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  buildSignedOutReader,
  buildSyntheticSession,
  buildSystemSession,
} from '@/application/use-cases/automations/build-guest-session'
import {
  offeredConditionsFor,
  offerReaderFacts,
} from '@/application/use-cases/tables/link-selection-offer'
import { listFilterForReader } from '@/application/use-cases/tables/list-filter-for-reader'
import { selectionOf } from '@/domain/models/app/tables/fields/field-types/relational/relationship-selection-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { findViewByKey, viewSortParam } from '@/domain/models/app/tables/views/view-read-service'
import type { FormOptionVisitor } from './resolve-form-option-sources'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  QueryFilter,
  TableReadError,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { LinkReader } from '@/application/use-cases/tables/linked-row-visibility'
import type { App } from '@/domain/models/app'

/** The respondent as the selection reads her: her session and role, or a visitor's. */
const respondentReaderOf = (app: App, visitor: FormOptionVisitor | undefined): LinkReader => {
  const id = visitor?.['id']
  if (typeof id !== 'string') return buildSignedOutReader(app)
  const role = typeof visitor?.['role'] === 'string' ? visitor['role'] : ''
  return { session: buildSyntheticSession(id), role, groups: [] }
}

/** How many keys one read names, far below both engines' parameter ceilings. */
const KEY_CHUNK = 500

/** The selection a link question's column declares, with the table it links to. */
const selectedLinkOf = (app: App, tableName: string, column: string) => {
  const field = findTableByName(app.tables, tableName)?.fields.find((f) => f.name === column)
  const loose = field as { readonly relatedTable?: unknown } | undefined
  const related = findTableByName(app.tables, String(loose?.relatedTable ?? ''))
  const selection = field?.type === 'relationship' ? selectionOf(field) : undefined
  return selection === undefined || related === undefined ? undefined : { related, selection }
}

/** `keys` in slices of {@link KEY_CHUNK}. */
const chunksOf = (keys: readonly string[]): readonly (readonly string[])[] =>
  Array.from({ length: Math.ceil(keys.length / KEY_CHUNK) }, (_, index) =>
    keys.slice(index * KEY_CHUNK, (index + 1) * KEY_CHUNK)
  )

/**
 * Among `keys` of the rows a link question of `tableName` names (its `column`),
 * those its selection holds, in the selection view's order; `undefined` when
 * the column declares no selection, so the option source alone decides.
 */
export const keysTheSelectionHolds = (input: {
  readonly app: App
  readonly tableName: string
  readonly column: string
  readonly keys: readonly string[]
  readonly visitor: FormOptionVisitor | undefined
}): Effect.Effect<
  readonly string[] | undefined,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, tableName, keys, visitor } = input
    const link = selectedLinkOf(app, tableName, input.column)
    if (link === undefined) return undefined
    if (keys.length === 0) return []
    const reader = respondentReaderOf(app, visitor)
    const facts = yield* offerReaderFacts(app, reader)
    const conditions = offeredConditionsFor({
      ...{ app, tableName, link, reader, facts },
      record: {},
      withFormAuthority: true,
    })
    if (conditions === undefined) return []
    const { related, selection } = link
    const view =
      selection.view === undefined ? undefined : findViewByKey(related.views, selection.view)
    const sort = viewSortParam(view?.sorts)
    const repo = yield* TableRepository
    const pages = yield* Effect.forEach(chunksOf(keys), (chunk) =>
      Effect.gen(function* () {
        const asked = { and: [...conditions, { field: 'id', operator: 'in', value: [...chunk] }] }
        const filter = yield* listFilterForReader(
          { app, tableName: related.name, filter: asked as QueryFilter },
          reader
        )
        return yield* repo.listRecords({
          // The form's authority: the option source already held the rows to the respondent's rule.
          session: buildSystemSession(),
          tableName: related.name,
          ...(filter && { filter }),
          ...(sort === undefined ? {} : { sort }),
        })
      })
    )
    return pages.flat().map((row) => String(row['id']))
  }).pipe(Effect.withSpan('forms.keys-the-selection-holds'))
