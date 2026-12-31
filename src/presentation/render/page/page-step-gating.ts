/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a step that writes given fields is offered to: a button, a menu's row, a
 * grid's action, a confirmation. The page holds what a step sends, so one
 * writing a field its reader may neither read nor write is left out of it.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { roleWithNoSession } from '@/domain/models/app/auth/anonymous-grant-service'
import { isCrudWriteOffered } from '@/domain/models/app/auth/crud-write-offer-service'
import {
  hasCreatePermissionForRoles,
  hasDeletePermissionForRoles,
  hasUpdatePermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import {
  placesBesideChildrenOf,
  rewritePlaces,
} from '@/domain/models/app/pages/component-places-service'
import { pruneNodes } from '@/domain/models/app/pages/component-prune-service'
import { withOfferedSteps } from '@/domain/models/app/pages/component-steps-service'
import {
  callerReaderFromSession,
  effectiveRolesOnTable,
} from '@/domain/models/app/tables/caller-record-gate-service'
import { forbiddenWriteFields } from '@/domain/models/app/tables/field-write-permission-service'
import { keyOf } from '@/presentation/render/resolve/component-rewrite'
import {
  answersRecords,
  readsAsDeclared,
  servesField,
  type JudgedReader,
} from '@/presentation/render/resolve/reader-field-judge'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

type Table = NonNullable<App['tables']>[number]

/** The grant an operation is judged by: a toggle creates the reader's row or deletes it. */
const GRANT_OF = { create: 'create', toggle: 'create', update: 'update' } as const

const ADMITS = {
  create: hasCreatePermissionForRoles,
  update: hasUpdatePermissionForRoles,
  delete: hasDeletePermissionForRoles,
}

/**
 * Whether the reader holds a write grant of the table named: her account does,
 * or a role an assignment gives her there, as the records API counts them. It
 * judges the steps of a page, a record page, a drawer and an edit form. A name
 * no table has restricts nobody.
 */
export function holdsWriteGrant(
  grant: keyof typeof ADMITS,
  tableName: string | undefined,
  { app, session }: Pick<JudgedReader, 'app' | 'session'>
): boolean {
  if (isCrudWriteOffered(grant, tableName, app.tables, session)) return true
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  const caller = callerReaderFromSession(session, app)
  if (table === undefined || caller === undefined) return false
  return ADMITS[grant](table, effectiveRolesOnTable(table, caller), app)
}

/**
 * Whether the reader may write `field` of `table` with a `crud` operation: the
 * table's grant, the field's own write rule, and, for a record already there,
 * a table that answers her its records.
 */
function mayWriteField(
  table: Table,
  field: string,
  operation: unknown,
  reader: JudgedReader
): boolean {
  const { app, session } = reader
  const grant = GRANT_OF[operation as keyof typeof GRANT_OF] as 'create' | 'update' | undefined
  if (grant === undefined || !holdsWriteGrant(grant, table.name, reader)) return false
  if (grant === 'update' && !answersRecords(table, reader)) return false
  const writer = {
    role: session?.role ?? roleWithNoSession(app),
    groups: session?.groups ?? [],
  }
  return forbiddenWriteFields(app, table.name, writer, { [field]: true }).length === 0
}

/** What a step writes: fields of a table, by an operation. */
interface Written {
  readonly table: Table | undefined
  readonly fields: readonly string[]
  readonly operation: unknown
}

/**
 * What a step standing on a record of `around` writes: the `data` of its `crud`
 * action, and the field its `editSelect` asks a new value for on that record.
 */
function writtenBy(step: object, around: Table | undefined, app: App): readonly Written[] {
  const action = keyOf(step, 'action')
  const data = keyOf(action, 'type') === 'crud' ? keyOf(action, 'data') : undefined
  const picked = keyOf(keyOf(step, 'editSelect'), 'field')
  const sent = {
    table: app.tables?.find((candidate) => candidate.name === keyOf(action, 'table')),
    operation: keyOf(action, 'operation'),
  }
  return [
    ...(isRecord(data) ? [{ ...sent, fields: Object.keys(data) }] : []),
    ...(typeof picked === 'string'
      ? [{ table: around, operation: 'update', fields: [picked.split('.')[0] ?? picked] }]
      : []),
  ]
}

/** Whether the reader may read or write every field written. */
const isOpenTo = (reader: JudgedReader, { table, fields, operation }: Written): boolean =>
  table === undefined ||
  table.fields
    .map((field) => field.name)
    .filter((name) => fields.includes(name))
    .every(
      (name) =>
        servesField(table, name, table.views ?? [], reader) ||
        mayWriteField(table, name, operation, reader)
    )

/**
 * Remove, at any depth, every step writing a field of its table the reader may
 * neither read nor write, wherever a component keeps its steps
 * (`component-steps-service.ts`), so nothing of what it sends is in the page.
 * One writing a field she may write stays, read or not: the field's name is
 * what the press sends. `page` is the page itself, for the record it is bound to.
 * Unchanged for an admin and on a mounted console (`readsAsDeclared`).
 */
export function withholdClosedFieldWrites(
  components: Page['components'],
  reader: JudgedReader,
  page?: Pick<Page, 'dataSource'>
): Page['components'] {
  if (!components || readsAsDeclared(reader)) return components
  const { app } = reader
  const tableNamed = (name: unknown) => app.tables?.find((candidate) => candidate.name === name)
  const gateOn = (entries: readonly unknown[], around: Table | undefined): readonly unknown[] => {
    // A component with a binding stands, with all it holds, on what that binding reads.
    const tableOf = (node: object) => {
      const binding = keyOf(node, 'dataSource')
      return binding === undefined ? around : tableNamed(keyOf(binding, 'table'))
    }
    const offered = (node: object) =>
      withOfferedSteps(node, (step) =>
        writtenBy(step, tableOf(node), app).every((one) => isOpenTo(reader, one))
      )
    return pruneNodes(entries, {
      keep: (node) => !isRecord(node) || offered(node) !== undefined,
      reshape: (node) => {
        const kept = offered(node) ?? node
        if (tableOf(node) === around) return kept
        const places = [['children'], ...placesBesideChildrenOf({ ...kept })]
        return rewritePlaces(kept, places, (held) => gateOn(held, tableOf(node)))
      },
      enters: (node) => tableOf(node) === around,
    })
  }
  return gateOn(components, tableNamed(keyOf(page?.dataSource, 'table'))) as Page['components']
}
