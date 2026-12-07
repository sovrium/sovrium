/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a GENERIC record sheet draws beyond its fields — a sheet bound to a
 * table that declares neither `recordFields` nor `related`, so everything it
 * shows is derived from the table:
 *
 *  - its tabs: Activity for a signed-in reader (the history route answers no
 *    one else), Comments when the table declares `comments`, Access when the
 *    table is an `auth.scopeTables` entry and the reader an admin (the only
 *    reader the grants listing answers), Permissions for an admin on any table
 *    (the only reader the permissions read answers). A tab whose read would be refused is
 *    not drawn, so opening a sheet fires no refused request;
 *  - whether the reader may delete the record (the menu's Delete);
 *  - the name a new record's sheet goes by ("New quote");
 *  - the fields the footer's "Edited … by …" reads;
 *  - "Linked from": one section per other table whose relationship points at
 *    this one and that the reader may read, with that table's derived fields
 *    and whether she may edit them, for a linked record opened in the sheet;
 *  - every word of the above in the page language.
 *
 * Resolved here, where the session and the tables are known; the island only
 * draws.
 */

import { labelForPhrase } from '@/domain/kernel/format/phrase-label'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { isAdminRole } from '@/domain/models/app/auth/permission-evaluation'
import {
  hasDeletePermission,
  hasDeletePermissionForRoles,
  hasUpdatePermission,
  hasUpdatePermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { readableName } from '@/domain/models/app/auth/readable-name-service'
import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
  resolveTranslationTokensDeep,
} from '@/domain/models/app/languages/translation-resolver'
import { reverseRelationsOf } from '@/domain/models/app/tables/reverse-relations-service'
import {
  tableLabel,
  tableLabelPlural,
  type TableDisplayNames,
} from '@/domain/models/app/tables/table-display-name-service'
import {
  buildCommentThreadIslandProps,
  resolveCommentsFields,
  resolveTableCommentsConfig,
} from '@/presentation/render/registry/social-components-helpers'
import { writeGateRoles } from '@/presentation/render/resolve/write-permission-gates'
import { boundTableOf } from '../elements/auth-form-fields'
import {
  applyDrawerFieldAccess,
  type DrawerFieldAccess,
  type DrawerHostFacts,
} from './resolve-record-drawer-access'
import { deriveTableEntries, type DrawerFieldLocale } from './resolve-record-drawer-fields'
import { callerAccess } from './resolve-record-drawer-related'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

type Table = NonNullable<Tables>[number]

/** How many records a "Linked from" section names. */
const LINKED_FROM_LIMIT = 5

/** One "Linked from" section: another table pointing here, and how its records open. */
export interface LinkedFromSection {
  readonly table: string
  readonly label: string
  readonly field: string
  readonly fields: unknown
  readonly canEdit: boolean
}

/** Everything a generic sheet draws beyond its fields — see the module note. */
export interface GenericSheet {
  readonly tabs: {
    readonly activity: boolean
    readonly comments?: Readonly<Record<string, unknown>>
    readonly access: boolean
    readonly permissions: boolean
  }
  readonly canDelete: boolean
  readonly newLabel: string
  readonly stamps?: { readonly at: string; readonly by?: string }
  readonly linkedFrom: readonly LinkedFromSection[]
  readonly limit: number
  readonly words: Readonly<Record<string, string>>
}

/** The interpreter keys the generic sheet draws, by the name the island reads them under. */
const WORD_KEYS: Readonly<Record<string, string>> = {
  details: 'recordDrawer.tabDetails',
  activity: 'recordDrawer.tabActivity',
  comments: 'recordDrawer.tabComments',
  access: 'recordDrawer.tabAccess',
  permissions: 'recordDrawer.tabPermissions',
  copyLink: 'recordDrawer.copyLink',
  moreActions: 'recordDrawer.moreActions',
  exportCsv: 'recordDrawer.exportCsv',
  delete: 'recordDrawer.delete',
  deletePrompt: 'recordDrawer.deletePrompt',
  linkedFrom: 'recordDrawer.linkedFrom',
  back: 'recordDrawer.back',
  edited: 'recordDrawer.edited',
  cancel: 'recordDrawer.cancel',
  discardChanges: 'recordDrawer.discardChanges',
  requiredNote: 'recordDrawer.requiredNote',
  loading: 'recordDrawer.loading',
  activityEmpty: 'recordDrawer.activityEmpty',
  activityCreated: 'recordDrawer.activityCreated',
  activityUpdated: 'recordDrawer.activityUpdated',
  activityDeleted: 'recordDrawer.activityDeleted',
  activityRestored: 'recordDrawer.activityRestored',
  activitySomeone: 'recordDrawer.activitySomeone',
  accessRegion: 'recordDrawer.accessRegion',
  accessBody: 'recordDrawer.accessBody',
  accessEmpty: 'recordDrawer.accessEmpty',
  accessName: 'recordDrawer.accessName',
  accessEmail: 'recordDrawer.accessEmail',
  accessRole: 'recordDrawer.accessRole',
  permissionsBody: 'recordDrawer.permissionsBody',
  permissionsRead: 'recordDrawer.permissionsRead',
  permissionsChange: 'recordDrawer.permissionsChange',
  permissionsDelete: 'recordDrawer.permissionsDelete',
  permissionsFields: 'recordDrawer.permissionsFields',
  permissionsReads: 'recordDrawer.permissionsReads',
  permissionsSets: 'recordDrawer.permissionsSets',
  yes: 'recordDrawer.permissionsYes',
  no: 'recordDrawer.permissionsNo',
  depends: 'recordDrawer.permissionsDepends',
  invalidJson: 'recordDrawer.invalidJson',
  createFailed: 'datatable.createFailed',
}

/** Who the generic sheet is resolved for. */
export interface GenericSheetInput {
  readonly component: Component | undefined
  readonly tables: Tables | undefined
  readonly session: SessionInfo | undefined
  readonly host: DrawerHostFacts | undefined
  readonly locale: DrawerFieldLocale
}

/** Whether the reader is signed in — a session, or a mounted console's caller. */
const isSignedIn = (input: GenericSheetInput): boolean =>
  input.session !== undefined || input.host?.console !== undefined

/** Whether the reader is an admin — the one reader the grants listing answers. */
const isAdmin = (input: GenericSheetInput): boolean =>
  input.session?.isUnrestricted === true ||
  isAdminRole(input.session?.role) ||
  input.host?.console?.admin === true

/** Whether the reader may delete, or edit, a record of `table` — the records API's answer. */
function mayWrite(operation: 'delete' | 'update', table: Table, input: GenericSheetInput): boolean {
  const { session, tables, host } = input
  if (host?.mode === 'open') {
    const check = operation === 'delete' ? hasDeletePermission : hasUpdatePermission
    return check(table, 'guest', tables, [])
  }
  if (host?.console?.admin === true) return true
  if (session === undefined) return false
  if (session.isUnrestricted === true) return true
  // Her role and her memberships in the one shape the records API judges a write on.
  const judge = operation === 'delete' ? hasDeletePermissionForRoles : hasUpdatePermissionForRoles
  return judge(table, writeGateRoles(session), tables)
}

/** The page language's words for every key the island draws. */
function wordsOf(locale: DrawerFieldLocale): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(WORD_KEYS).map(([name, key]) => [
      name,
      resolveInterpreterString(key, locale.currentLang, locale.languages),
    ])
  )
}

/**
 * On the console, the `report.*` words a save failed by a server error is told
 * in (its request id, the copy control, the report link), only where the page
 * language differs from the English the island is written in.
 */
function consoleReportWords(input: GenericSheetInput): Readonly<Record<string, string>> {
  if (input.host?.console === undefined) return {}
  const { currentLang, languages } = input.locale
  return resolveInterpreterStringOverrides(['report.'], currentLang, languages) ?? {}
}

/**
 * The Comments tab's thread props, when the table declares comments and the
 * reader is signed in — a console caller included. Her own comment rights
 * (`host.comments`) ride along: whether she may write (`canComment`, the box
 * and Reply), and `readsComments: false` when her role may not read them, so
 * the sheet draws no tab unless a share of the record lets her comment.
 */
function commentsTab(table: Table, input: GenericSheetInput) {
  if (table.comments === undefined || !isSignedIn(input)) return undefined
  const rights = input.host?.comments
  const { currentLang, languages } = input.locale
  const placeholder = resolveInterpreterString('comments.placeholder', currentLang, languages)
  const emptyText = resolveInterpreterString('comments.noComments', currentLang, languages)
  const fields = resolveCommentsFields(
    undefined,
    { table: table.name },
    {},
    { placeholder, emptyText }
  )
  const { recordId: _unbound, ...props } = buildCommentThreadIslandProps({
    fields: { ...fields, sort: 'oldest' },
    elementProps: {},
    ...(input.session === undefined ? {} : { session: input.session }),
    threading: resolveTableCommentsConfig(table.name, input.tables).threading,
    ...(rights === undefined ? {} : { canComment: rights.canComment }),
    uiStrings: resolveInterpreterStringOverrides(
      ['comments.', 'form.saving', 'form.deleting'],
      currentLang,
      languages
    ),
  })
  const judged = rights?.canReadComments === false ? { ...props, readsComments: false } : props
  // A mounted console renders with no session, and its every caller is signed in.
  return input.session === undefined ? { ...judged, signedIn: true } : judged
}

/** The fields the footer's last change reads: the first updated-at, and updated-by, field. */
function stampsOf(table: Table): GenericSheet['stamps'] {
  const at = table.fields.find((field) => field.type === 'updated-at')?.name
  const by = table.fields.find((field) => field.type === 'updated-by')?.name
  if (at === undefined) return undefined
  return { at, ...(by === undefined ? {} : { by }) }
}

/** A `$t:` label in the page language. */
const translatorOf =
  (locale: DrawerFieldLocale) =>
  (text: string): string =>
    resolveTranslationTokensDeep(text, locale.currentLang, locale.languages) as string

/**
 * What one record of a table is, in the page language: its singular `label`,
 * else its name made readable (`stock_movements` reads « Stock movements »).
 * A record sheet heads a record holding no text value with it and the
 * record's id (« Quote 3 »), on the server and in the island alike.
 */
export const recordNounOf = (table: TableDisplayNames, locale: DrawerFieldLocale): string =>
  table.label === undefined ? readableName(table.name) : tableLabel(table, translatorOf(locale))

/**
 * Whether a section's entries hold a field other than its link — asked only
 * of a reader the table hides fields from: an unwritable field is still read,
 * and a reader who reads everything keeps every section she always had.
 */
const readsBeyondLink = (
  fields: unknown,
  link: string,
  access: DrawerFieldAccess | undefined
): boolean =>
  (access?.unreadable.length ?? 0) === 0 ||
  (Array.isArray(fields) &&
    fields.some((entry) => (entry as { readonly name?: unknown } | null)?.name !== link))

/**
 * The "Linked from" sections the reader may read, each with the fields she may
 * read: none for a table whose link to the record she may not read, nor one of
 * whose other fields she may read none.
 */
function linkedFromOf(table: Table, input: GenericSheetInput): readonly LinkedFromSection[] {
  const caller = {
    session: input.session,
    guest: input.host?.mode === 'guest',
    openApp: input.host?.mode === 'open',
  }
  return reverseRelationsOf(table.name, input.tables).flatMap((relation) => {
    const source = input.tables?.find((candidate) => candidate.name === relation.table)
    if (source === undefined || !callerAccess(source, input.tables, caller).read) return []
    const access = input.host?.linkedAccess?.[source.name]
    // A link she may not read: the records API would refuse her filter on it.
    if (access?.unreadable.includes(relation.field) === true) return []
    const derived = deriveTableEntries(source, input.tables, input.locale)
    const localized = resolveTranslationTokensDeep(
      derived,
      input.locale.currentLang,
      input.locale.languages
    )
    const fields = applyDrawerFieldAccess(localized, access)
    if (!readsBeyondLink(fields, relation.field, access)) return []
    return [
      {
        table: source.name,
        label: tableLabelPlural(source, translatorOf(input.locale)),
        field: relation.field,
        fields,
        canEdit: mayWrite('update', source, input),
      },
    ]
  })
}

/** The table a generic sheet is bound to: table-bound, declaring no `recordFields` nor `related`. */
function genericSheetTable(input: GenericSheetInput): Table | undefined {
  const { component } = input
  const tableName = boundTableOf(component)
  const recordFields =
    component !== undefined && 'recordFields' in component ? component.recordFields : undefined
  const related = component !== undefined && 'related' in component ? component.related : undefined
  const derives = recordFields === undefined && related === undefined
  return typeof tableName === 'string' && derives
    ? input.tables?.find((candidate) => candidate.name === tableName)
    : undefined
}

/**
 * The create-mode heading: "New <label>" for a table that declares a singular
 * `label`, else the plain "New record" — a raw table name is usually plural, and
 * the singular is never derived from it.
 */
function newRecordLabel(table: Table, locale: GenericSheetInput['locale']): string {
  const { currentLang, languages } = locale
  if (table.label === undefined)
    return resolveInterpreterString('datatable.newRecord', currentLang, languages)
  const template = resolveInterpreterString('recordDrawer.newRecord', currentLang, languages)
  // Sentence case: "New quote", the label lowered inside the phrase.
  const label = labelForPhrase(template, '{label}', tableLabel(table, translatorOf(locale)))
  return fillPlaceholders(template, { label })
}

/**
 * The generic sheet's resolution, or `undefined` for a sheet that is not one —
 * bound to a system endpoint, or declaring its own `recordFields` or `related`.
 */
export function resolveGenericSheet(input: GenericSheetInput): GenericSheet | undefined {
  const table = genericSheetTable(input)
  if (table === undefined) return undefined
  const words = { ...wordsOf(input.locale), ...consoleReportWords(input) }
  const comments = commentsTab(table, input)
  const stamps = stampsOf(table)
  return {
    tabs: {
      activity: isSignedIn(input),
      ...(comments === undefined ? {} : { comments }),
      access: input.host?.scoped === true && isAdmin(input),
      permissions: isAdmin(input),
    },
    canDelete: mayWrite('delete', table, input),
    newLabel: newRecordLabel(table, input.locale),
    ...(stamps === undefined ? {} : { stamps }),
    linkedFrom: linkedFromOf(table, input),
    limit: LINKED_FROM_LIMIT,
    words,
  }
}
