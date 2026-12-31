/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { requiredFieldsToOpen } from '@/domain/models/app/auth/organization-record-service'
import { applyCrudFieldOverrides } from './crud-form-chrome'
import { buildResolvedFieldDefs } from './crud-form-field-resolver'
import type { ResolvedFieldDef } from './crud-form-types'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'
import type { FieldWriter } from '@/domain/models/app/tables/field-write-permission-service'

/**
 * The fields asked with a new organisation: those the table describing one
 * (`auth.organizations.table`) requires and has no default for, in its own
 * order, resolved as a form over that table resolves them (label, control,
 * options, rules, help): the names the opening is refused without.
 *
 * Only a field the opener may set is given: she opens it as its owner-to-be,
 * so what an owner or a member of an organisation may write counts as hers.
 * One held from her is never named to her, here or by the refusal, so where the
 * table requires such a field she cannot open one. None in an app naming no
 * such table.
 */
export function describingRecordFields(
  app: App,
  opener: FieldWriter | undefined,
  lang: string | undefined
): readonly ResolvedFieldDef[] {
  const tableName = app.auth?.organizations?.table
  if (tableName === undefined || opener === undefined) return []
  const fields = requiredFieldsToOpen(app, opener).map((field) => ({ field }))
  if (fields.length === 0) return []
  const asked = { type: 'form', fields } as Component
  return applyCrudFieldOverrides(
    buildResolvedFieldDefs(app.tables, tableName, asked, app.buckets),
    undefined,
    { lang, languages: app.languages }
  )
}
