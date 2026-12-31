/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import {
  anonymousGrant,
  servesMountedOperator,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { hasReadPermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'
import {
  mayCreate,
  writeGateRoles,
  type RecordCreateOffer,
} from '@/domain/models/app/pages/record-create-offer-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { isFillableByFile } from '@/domain/models/app/tables/import-fillable-field-service'
import { importFieldsFor } from '@/domain/models/app/tables/import-reader-fields-service'
import { findMissingRequiredFieldNames } from '@/domain/models/app/tables/required-fields-validation'
import { declaredFieldLabel } from '@/presentation/design/field-display'
import { resolveTableImportFields } from '@/presentation/render/props/data-table-field-inputs'
import { withOptionLabels } from './import-header-labels'
import { withLanguageTargets } from './import-language-targets'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'
import type { FieldWriter } from '@/domain/models/app/tables/field-write-permission-service'

/**
 * The render-time gate of an `openImport` button: drawn only for a reader the
 * table lets create records and read them, and stamped with the fields she may
 * read and fill, which the import dialog maps a CSV onto.
 *
 * An import writes records, so it follows the create gate a grid's add-row
 * follows: ABSENT, never disabled, for a reader who may not create — a disabled
 * control still tells the reader the table exists and what it would accept, and
 * offering a control the records API would refuse is a dead end. The check and
 * the import answer a reader who may not read the table as for a table that does
 * not exist, so she is drawn no button either. A mounted
 * console page renders without a session, so there the caller's stated powers
 * decide: no `edit-operations`, no import.
 */

type Table = NonNullable<App['tables']>[number]

/** The facts the gate reads about the request. */
export type OpenImportGateContext = RecordCreateOffer

/** The table an `openImport` action names, or `undefined` when the node holds none. */
export function openImportTable(node: unknown): string | undefined {
  const { action } = (node ?? {}) as { readonly action?: unknown }
  if (typeof action !== 'object' || action === null) return undefined
  const { action: kind, table } = action as { readonly action?: unknown; readonly table?: unknown }
  return kind === 'openImport' && typeof table === 'string' ? table : undefined
}

/** Whether the caller may read `tableName`: what an import asks beside {@link mayCreate}. */
function mayRead(tableName: string, { app, granted, session }: OpenImportGateContext): boolean {
  // The operator of a mounted console reads every table the mount carries.
  if (granted !== undefined || servesMountedOperator(app)) return true
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (servesNoAuthVisitor(app)) return anonymousGrant(table, 'read', app)
  return session !== undefined && hasReadPermissionForRoles(table, writeGateRoles(session), app)
}

/** Keep every node but an `openImport` button its reader may not use. */
export function isOpenImportAdmitted(node: unknown, ctx: OpenImportGateContext): boolean {
  const table = openImportTable(node)
  return table === undefined || (mayCreate(table, ctx) && mayRead(table, ctx))
}

/** The id of the hidden Import button a menu's `openImport` items for `table` press. */
export const menuImportButtonId = (table: string): string => `sovrium-menu-import-${table}`

/**
 * A menu's `openImport` items, under the Import button's own gate: dropped for
 * a reader the table does not let create and read records, and pointed at the hidden
 * Import button the page carries for that table (`action.trigger`,
 * {@link withMenuImportButtons}). A node with no such item is returned by
 * reference.
 */
export function gateMenuImportItems(node: object, ctx: OpenImportGateContext): object {
  const { menuItems } = node as { readonly menuItems?: unknown }
  if (!Array.isArray(menuItems) || !menuItems.some((item) => openImportTable(item) !== undefined))
    return node
  return {
    ...node,
    menuItems: menuItems
      .filter((item) => isOpenImportAdmitted(item, ctx))
      .map((item: unknown) => {
        const table = openImportTable(item)
        if (table === undefined) return item
        const { action } = item as { readonly action: object }
        return { ...(item as object), action: { ...action, trigger: menuImportButtonId(table) } }
      }),
  }
}

/**
 * The page's components, followed by one hidden Import button per table a
 * menu item imports into: an `openImport` button like any other, so the same
 * gate keeps it only for a reader who may import there and stamps the fields
 * its dialog maps a CSV onto, and the same island opens that dialog. Picking
 * the menu item presses it (the menu island replaces its own markup when it
 * mounts, so the button cannot live inside the menu). A page with no import
 * item is returned by reference.
 */
export function withMenuImportButtons(components: Page['components']): Page['components'] {
  const imports = new Map(
    objectNodes(components).flatMap((node) =>
      Array.isArray(node['menuItems'])
        ? node['menuItems'].flatMap((item: unknown) => {
            const table = openImportTable(item)
            const { label } = item as { readonly label?: unknown }
            return table === undefined
              ? []
              : [[table, typeof label === 'string' ? label : ''] as const]
          })
        : []
    )
  )
  if (components === undefined || imports.size === 0) return components
  const buttons = [...imports].map(([table, label]) => ({
    type: 'button',
    content: label,
    action: { action: 'openImport', table },
    props: { id: menuImportButtonId(table), hidden: true },
  }))
  return [...components, ...(buttons as NonNullable<Page['components']>)]
}

/** Whose field rules an import follows: the reader's own, or the guest the API reads a visitor as. */
const fieldReaderOf = ({ session }: OpenImportGateContext): FieldWriter =>
  session === undefined
    ? { role: GUEST_USER_ID, groups: [] }
    : { role: session.role, groups: session.groups ?? [] }

/**
 * The label of each field a new record of `related` needs, by name: the
 * required ones without a default. Named only to a reader who may add there,
 * and only those she may read, the ones an import tells her about; a field with
 * no label is left out, its name being all there is to say.
 */
function neededFieldLabels(
  related: Table,
  ctx: OpenImportGateContext
): readonly (readonly [string, string])[] {
  if (!mayCreate(related.name, ctx)) return []
  const caller = fieldReaderOf(ctx)
  return findMissingRequiredFieldNames(related, {}).flatMap((name) => {
    const label = declaredFieldLabel(related.fields.find((field) => field.name === name))
    if (label === undefined) return []
    return isFieldReadableByCaller(ctx.app, related.name, caller, name) ? [[name, label]] : []
  })
}

/**
 * What a link's table is called, by its plural label, else its label, and the
 * fields a new record there needs ({@link neededFieldLabels}): the words of an
 * import that adds records to it. Nothing where neither has a label.
 */
function relatedNames(related: Table, ctx: OpenImportGateContext): object {
  const label = related.labelPlural ?? related.label
  const needed = neededFieldLabels(related, ctx)
  if (label === undefined && needed.length === 0) return {}
  return {
    related: {
      ...(label !== undefined && { label }),
      ...(needed.length > 0 && { fields: Object.fromEntries(needed) }),
    },
  }
}

/** What a link's own declaration says of the table it goes to: its name, and the field shown for a record. */
const NAMES_THE_LINKED_TABLE: ReadonlySet<string> = new Set(['relatedTable', 'displayField'])

/**
 * A link's metadata joined by {@link relatedNames}. To a reader who may not read
 * the table it goes to, nothing of that table is named: the dialog then calls it
 * by the link's own label.
 */
function linkMeta(meta: object, related: Table | undefined, ctx: OpenImportGateContext): object {
  if (related === undefined) return meta
  if (mayRead(related.name, ctx)) return { ...meta, ...relatedNames(related, ctx) }
  const { edit, ...own } = meta as { readonly edit?: object }
  if (edit === undefined) return own
  const kept = Object.entries(edit).filter(([key]) => !NAMES_THE_LINKED_TABLE.has(key))
  return { ...own, edit: Object.fromEntries(kept) }
}

/** Each link's metadata as {@link linkMeta} leaves it, any other field's as it is. */
const withRelatedNames = (
  fieldMeta: Readonly<Record<string, unknown>>,
  fields: ReadonlyArray<{ readonly name: string }>,
  ctx: OpenImportGateContext
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(fieldMeta).map(([name, meta]) => {
      const field = fields.find((candidate) => candidate.name === name) ?? {}
      const { relatedTable } = field as { readonly relatedTable?: unknown }
      const related = ctx.app.tables?.find((table) => table.name === relatedTable)
      return [name, linkMeta((meta ?? {}) as object, related, ctx)]
    })
  )

/**
 * The fields of `table` a file of its reader may fill: her own
 * ({@link importFieldsFor}), and for the operator of a mounted console every
 * field a file can, since she reads and changes all those of the tables she edits.
 */
const fillableFields = (table: Table, ctx: OpenImportGateContext): ReadonlySet<string> =>
  ctx.granted === undefined
    ? importFieldsFor(ctx.app, table, fieldReaderOf(ctx)).fillable
    : new Set(table.fields.filter(isFillableByFile).map(({ name }) => name))

/**
 * An `openImport` button with the fields of its table its reader may fill from a
 * file stamped under `props._import`, which the button renderer hands to the
 * import island. The server says which column goes to which of them. Any
 * other node is returned untouched.
 */
export function stampOpenImportFields(
  node: object,
  ctx: OpenImportGateContext & { readonly hostApp?: App }
): object {
  const { app, hostApp } = ctx
  const tableName = openImportTable(node)
  if (tableName === undefined) return node
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (table === undefined) return node
  const { props } = node as { readonly props?: Record<string, unknown> }
  // A translatable field takes one column per language its app declares (`name.fr`).
  const { languages } = hostApp ?? app
  const fillable = fillableFields(table, ctx)
  // Narrowed first, so a field left out leaves none of its languages behind.
  const { tableFields, fieldMeta } = resolveTableImportFields(table, app.tables)
  const offered = {
    tableFields: tableFields.filter((name) => fillable.has(name)),
    fieldMeta: Object.fromEntries(Object.entries(fieldMeta).filter(([name]) => fillable.has(name))),
  }
  const fields = withLanguageTargets(offered, table, languages)
  return {
    ...node,
    props: {
      ...props,
      _import: {
        ...fields,
        fieldMeta: withRelatedNames(
          withOptionLabels(fields.fieldMeta, table, fields.tableFields, app.languages),
          table.fields,
          ctx
        ),
      },
    },
  }
}
