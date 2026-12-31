/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rules a link's `selection` needs the whole app for: run by `AppSchema`
 * (`validateAppDeclarations`), so `sovrium validate` and `sovrium start`
 * refuse the same config with the same sentence.
 *
 * The read rules keep the choices from telling anyone a value they could not
 * read: a picker offers, and a write accepts, records by comparing and ordering
 * fields, so every field the view's filter or its sort or the selection
 * compares, and every field of the record it reads, must be readable whole by
 * every role that may write the link: readable under the read rule the records
 * route applies (`isFieldReadableByCaller`), and not masked
 * (`unmaskedFieldReader`). A form that writes the link is held to the same rule
 * by `app-link-selection-form-validation.ts`.
 *
 * A many-to-many link that the other table also writes through its reciprocal
 * field takes no selection: a pair added from that side would never be judged.
 *
 * Who writes is judged per principal: each role on its own, and each declared
 * group with each role whose own grants do not already let it write (a
 * `group:` write grant lets every member write, whatever her role). Who reads
 * is judged on that principal's own grants and nothing more: a field opened to
 * a group a writer's role may hold through some accounts and not others reads
 * for those accounts only, and the config cannot tell which accounts write, so
 * a writer whose read of the field rests on a group she may not belong to is
 * refused.
 */

import {
  hasCreatePermission,
  hasUpdatePermission,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { assignableRoleNames } from '@/domain/models/app/auth/roles'
import {
  isFieldReadableByCaller,
  isSystemField,
  unmaskedFieldReader,
} from '@/domain/models/app/tables/field-read-filter-service'
import { forbiddenWriteFields } from '@/domain/models/app/tables/field-write-permission-service'
import { queryViewReadRefusal } from '@/domain/models/app/tables/views/query-view-validation'
import {
  findDeclaredView,
  findViewByKey,
  isQueryView,
} from '@/domain/models/app/tables/views/view-read-service'
import { isManyToManyField, reciprocalFieldOf } from './many-to-many-reciprocal-service'
import {
  comparedFieldNames,
  currentUserFieldNames,
  recordFieldNames,
  selectionOf,
  type LinkSelection,
} from './relationship-selection-service'
import type { App } from '@/domain/models/app'

type AppTable = NonNullable<App['tables']>[number]

/** The structural shape this rule reads off a declared field. */
type LooseField = {
  readonly name: string
  readonly type: string
  readonly relatedTable?: string
  readonly relationType?: string
}

/** Where a refusal is said: `<table>.<field>`. */
const whereOf = (table: AppTable, field: LooseField): string => `${table.name}.${field.name}`

/** Whether `name` is a field of `table`, an engine column included. */
const hasField = (table: AppTable, name: string): boolean =>
  isSystemField(name) || table.fields.some((field) => field.name === name)

/** Someone the config lets write a link: a role, alone or as a member of one group. */
interface LinkWriter {
  readonly role: string
  readonly groups: readonly string[]
  /** How a refusal names her: `the role "<role>"`, or `the group "<group>"`. */
  readonly named: string
}

/** Whether `writer` may write `field` of `table`: a create or update grant, and the field's write rule. */
const writesLink = (
  app: App,
  table: AppTable,
  field: LooseField,
  writer: Omit<LinkWriter, 'named'>
): boolean => {
  const { role, groups } = writer
  const writes =
    hasCreatePermission(table, role, app.tables, groups) ||
    hasUpdatePermission(table, role, app.tables, groups)
  return (
    writes && forbiddenWriteFields(app, table.name, writer, { [field.name]: true }).length === 0
  )
}

/**
 * Everyone who may write `field` of `table`: each role on its own grants, then
 * each declared group with each role that writes only through it.
 */
const linkWriters = (app: App, table: AppTable, field: LooseField): readonly LinkWriter[] => {
  const roles = [...assignableRoleNames(app)]
  const byRole = roles
    .filter((role) => writesLink(app, table, field, { role, groups: [] }))
    .map((role) => ({ role, groups: [], named: `the role "${role}"` }))
  const groupNames = (app.auth?.groups ?? []).map((group) => group.name)
  const byGroup = groupNames.flatMap((group) =>
    roles
      .filter((role) => !byRole.some((writer) => writer.role === role))
      .filter((role) => writesLink(app, table, field, { role, groups: [group] }))
      .map((role) => ({ role, groups: [group], named: `the group "${group}"` }))
  )
  return [...byRole, ...byGroup]
}

/** How a writer reads a field the choices depend on: not at all, only masked, or whole. */
export type SelectionRead = 'unreadable' | 'masked' | 'whole'

/** How `writer` reads `name` of `tableName`. */
const readOf = (
  app: App,
  tableName: string,
  writer: Omit<LinkWriter, 'named'>,
  name: string
): SelectionRead => {
  if (!isFieldReadableByCaller(app, tableName, writer, name)) return 'unreadable'
  return unmaskedFieldReader(app, tableName, writer)(name) ? 'whole' : 'masked'
}

/** What a refusal says of a field read only in part: `without being allowed to read`, or `but reads only masked`. */
export const readClause = (read: Exclude<SelectionRead, 'whole'>): string =>
  read === 'masked' ? 'but reads only masked' : 'without being allowed to read'

/** The first writer and field among `names` of `tableName` she does not read whole. */
const unreadable = (
  app: App,
  tableName: string,
  writers: readonly LinkWriter[],
  names: readonly string[]
):
  | {
      readonly writer: LinkWriter
      readonly name: string
      readonly read: Exclude<SelectionRead, 'whole'>
    }
  | undefined =>
  writers
    .flatMap((writer) =>
      names.map((name) => ({ writer, name, read: readOf(app, tableName, writer, name) }))
    )
    .find(
      (
        entry
      ): entry is {
        readonly writer: LinkWriter
        readonly name: string
        readonly read: Exclude<SelectionRead, 'whole'>
      } => entry.read !== 'whole'
    )

/** The fields a selection's view orders its records by. */
export const viewSortFieldNames = (
  view: { readonly sorts?: readonly { readonly field: string }[] } | undefined
): readonly string[] => [...new Set((view?.sorts ?? []).map((sort) => sort.field))]

/**
 * A many-to-many link the other table also writes, through its reciprocal
 * field: the reciprocal's name, or `undefined`.
 */
const writtenFromTheOtherSide = (
  app: App,
  table: AppTable,
  field: LooseField
): string | undefined => {
  const candidate = field as Parameters<typeof isManyToManyField>[0]
  if (!isManyToManyField(candidate)) return undefined
  return reciprocalFieldOf(app.tables, table, candidate)?.name
}

/** The field types that hold a person, the only ones `$currentUser` is compared with. */
const PERSON_TYPES: ReadonlySet<string> = new Set(['user', 'created-by', 'updated-by'])

/** A selection comparing `$currentUser` with a related field that holds no person is refused. */
const personRefusal = (
  where: string,
  related: AppTable,
  selection: LinkSelection
): string | undefined => {
  const notAPerson = currentUserFieldNames(selection.filter).find((name) => {
    const type = related.fields.find((candidate) => candidate.name === name)?.type
    return type !== undefined && !PERSON_TYPES.has(type)
  })
  return notAPerson === undefined
    ? undefined
    : `${where}: selection compares "${related.name}.${notAPerson}" with $currentUser, which is not a user, created-by or updated-by field`
}

/**
 * The refusal of a `selection.view` the related table does not declare, or
 * declares written as a query (never served as records), or `undefined`.
 */
const selectionViewRefusal = (
  where: string,
  related: AppTable,
  key: string | undefined
): string | undefined => {
  if (key === undefined) return undefined
  const view = findDeclaredView(related.views, key)
  if (view === undefined)
    return `${where}: selection.view "${key}" is not a view of "${related.name}"`
  return isQueryView(view)
    ? queryViewReadRefusal(`${where}.selection.view`, view.id, related.name)
    : undefined
}

/** The shape refusals: the link type, an empty selection, a missing view, field or record field. */
const shapeRefusal = (
  table: AppTable,
  field: LooseField,
  related: AppTable,
  selection: LinkSelection
): string | undefined => {
  const where = whereOf(table, field)
  if (field.relationType === 'one-to-many') {
    return `${where}: selection applies to a link this table stores (many-to-one, one-to-one or many-to-many), not to one-to-many`
  }
  if (selection.view === undefined && selection.filter === undefined) {
    return `${where}: selection needs a view, a filter, or both`
  }
  const viewRefusal = selectionViewRefusal(where, related, selection.view)
  if (viewRefusal !== undefined) return viewRefusal
  const missing = comparedFieldNames(selection.filter).find((name) => !hasField(related, name))
  if (missing !== undefined) {
    return `${where}: selection.filter names "${missing}", which "${related.name}" does not have`
  }
  const missingOwn = recordFieldNames(selection.filter).find((name) => !hasField(table, name))
  if (missingOwn !== undefined) {
    return `${where}: selection.filter reads $record.${missingOwn}, which "${table.name}" does not have`
  }
  return personRefusal(where, related, selection)
}

/** The read refusals: a compared, sorted or read field some role writing the link does not read whole. */
const readRefusal = (
  app: App,
  link: {
    readonly table: AppTable
    readonly field: LooseField
    readonly related: AppTable
    readonly selection: LinkSelection
  }
): string | undefined => {
  const { table, field, related, selection } = link
  const where = whereOf(table, field)
  const writers = linkWriters(app, table, field)
  const view =
    selection.view === undefined ? undefined : findViewByKey(related.views, selection.view)
  const compared = [
    ...new Set([...comparedFieldNames(view?.filters), ...comparedFieldNames(selection.filter)]),
  ]
  const hidden = unreadable(app, related.name, writers, compared)
  if (hidden !== undefined) {
    return `${where}: selection compares "${related.name}.${hidden.name}", which ${hidden.writer.named} may write this link ${readClause(hidden.read)}`
  }
  const sorted = unreadable(app, related.name, writers, viewSortFieldNames(view))
  if (sorted !== undefined) {
    return `${where}: selection.view "${selection.view ?? ''}" sorts by "${related.name}.${sorted.name}", which ${sorted.writer.named} may write this link ${readClause(sorted.read)}`
  }
  const hiddenOwn = unreadable(app, table.name, writers, recordFieldNames(selection.filter))
  if (hiddenOwn !== undefined) {
    return `${where}: selection reads $record.${hiddenOwn.name}, which ${hiddenOwn.writer.named} may write this link ${readClause(hiddenOwn.read)}`
  }
  return undefined
}

/** A selection on a many-to-many link the other table also writes is refused. */
const reciprocalRefusal = (app: App, table: AppTable, field: LooseField): string | undefined => {
  const reciprocal = writtenFromTheOtherSide(app, table, field)
  if (reciprocal === undefined) return undefined
  return `${whereOf(table, field)}: selection applies to a many-to-many link no other field writes, and "${field.relatedTable ?? ''}.${reciprocal}" writes this one from the other side`
}

/** The refusal for one relationship field, or `undefined` when it is sound. */
const refusalOf = (app: App, table: AppTable, field: LooseField): string | undefined => {
  const selection = selectionOf(field)
  if (selection === undefined) return undefined
  const related = app.tables?.find((candidate) => candidate.name === field.relatedTable)
  // A related table the app does not declare is refused by its own rule.
  if (related === undefined) return undefined
  return (
    shapeRefusal(table, field, related, selection) ??
    reciprocalRefusal(app, table, field) ??
    readRefusal(app, { table, field, related, selection })
  )
}

/**
 * Every `selection` resolves and tells nobody a value they may not read. The
 * first refusal, in declaration order.
 */
export const validateRelationshipSelections = (app: Pick<App, 'tables'>): true | string => {
  const full = app as App
  const refusal = (full.tables ?? [])
    .flatMap((table) =>
      (table.fields as readonly LooseField[])
        .filter((field) => field.type === 'relationship')
        .map((field) => refusalOf(full, table, field))
    )
    .find((verdict): verdict is string => verdict !== undefined)
  return refusal ?? true
}
