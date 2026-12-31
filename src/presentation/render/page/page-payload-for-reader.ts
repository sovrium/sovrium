/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE place a page's island payload is filtered for its reader.
 *
 * Every island on a page serialises its own props into a `data-island-props`
 * attribute, from whichever renderer draws it. Filtering at each of those
 * renderers would leave the next component unfiltered until someone thought of
 * it. So the filter runs here, over the finished document, on EVERY
 * `data-island-props` it carries: no renderer can serialise around it, and a new
 * component is covered the day it ships.
 *
 * It is fed by the same answer every per-component narrowing reads — the table
 * API's own account of what this caller may read of each table
 * (`readTableAsCaller`, through `readableFieldsOf`) — and drops, from each
 * payload, everything that names a field she may not read, or that the view
 * she reads the table through leaves out where that view alone admits her
 * (`island-props-for-reader.ts`). Server-drawn controls are not JSON: the
 * forms that draw them narrow their own field list from the same answer
 * (`crud-form-field-resolver.ts`).
 *
 * Only tables whose field names occur in the document are read, so a page that
 * names no field of a table costs no read of it. A no-op where a page names
 * its tables as declared (`tableAnswersFor`): a render outside the page route
 * funnel, and the operator console mounted in an app.
 */

import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  roleWithNoSession,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { readableFieldsOf } from '@/presentation/render/props/caller-table-inputs'
import { writeOnlyNamedTo } from '@/presentation/render/props/closed-fields-for-reader'
import { islandPropsForReader } from '@/presentation/render/props/island-props-for-reader'
import {
  hidesNothing,
  viewKeyOf,
  type ReaderFieldModel,
  type ReaderFieldScope,
} from '@/presentation/render/props/island-props-reader-scope'
import { tableScopeOf, termsOf } from '@/presentation/render/props/table-field-scope'
import { tableAnswersFor } from '@/presentation/render/resolve/table-answers'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Tables } from '@/domain/models/app/tables'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

type Table = Tables[number]

/**
 * The names and terms hidden on every table that declares them. A table not
 * read here counts every field it declares as readable — it named none in the
 * document, so it may hold a readable field of the same name.
 */
function everywhereScope(
  app: App,
  byTable: ReadonlyMap<string, ReaderFieldScope>
): ReaderFieldScope {
  const readable = (app.tables ?? []).flatMap((table) => {
    const scope = byTable.get(table.name)
    const shown = table.fields.filter((field) => scope?.hiddenNames.has(field.name) !== true)
    return shown.flatMap((field) => [field.name, ...termsOf(field)])
  })
  const shown = new Set(readable)
  const scopes = [...byTable.values()]
  return {
    hiddenNames: new Set(scopes.flatMap((s) => [...s.hiddenNames]).filter((n) => !shown.has(n))),
    hiddenTerms: new Set(scopes.flatMap((s) => [...s.hiddenTerms]).filter((t) => !shown.has(t))),
  }
}

/** Whether the table itself answers its reader, rather than one of its views alone. */
const answersHer = (callerTable: CallerTableView): boolean =>
  callerTable.permissionMap?.table.read === true

/**
 * The fields of a table that answers her no permission map the caller may
 * read, by the predicate its views are masked with (`isFieldReadableByCaller`),
 * less the copied values her records leave out.
 */
function fieldsReadThroughViews(
  app: App,
  session: SessionInfo | undefined,
  { table, callerTable }: { readonly table: Table; readonly callerTable: CallerTableView }
): readonly string[] {
  const reader = callerReaderFromSession(session, app)
  const caller =
    reader === undefined || isGuestSession(reader.userId)
      ? { role: roleWithNoSession(app), groups: [] }
      : { role: reader.role, groups: reader.groups }
  return table.fields
    .map((field) => field.name)
    .filter(
      (name) =>
        callerTable.refusedValues?.includes(name) !== true &&
        isFieldReadableByCaller(app, table.name, caller, name)
    )
}

/** The fields of a table answering her that some record of it shows her, whichever role opens them. */
const readOnSomeRecord = (table: Table, callerTable: CallerTableView): readonly string[] => [
  ...readableFieldsOf(table, callerTable),
  ...(callerTable.recordRoleFields ?? []),
]

/** What one reader is told of the fields of a table she reads through its views. */
interface ToldThroughViews {
  readonly table: Table
  /** The fields its views may serve her, each under its own rule. */
  readonly readable: readonly string[]
  /** The write-only fields the records API names to her. */
  readonly named: ReadonlySet<string>
}

/** The scope of each view that lists its fields, by its id and by its name: its list decides. */
const listedViewScopes = ({ table, readable, named }: ToldThroughViews) =>
  (table.views ?? []).flatMap((view) => {
    const listed = new Set<string>(view.fields ?? [])
    if (listed.size === 0) return []
    const own = (names: Iterable<string>) => [...names].filter((name) => listed.has(name))
    const scope = tableScopeOf(table, own(readable), new Set(own(named)))
    return [view.id, view.name].map((key) => [viewKeyOf(table.name, String(key)), scope] as const)
  })

/** Every declared field of each table, read or not. */
const declaredFields = (app: App): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    (app.tables ?? []).map((table) => [table.name, new Set(table.fields.map(({ name }) => name))])
  )

/** The scope of each table answering her nothing itself, and of each of its views listing fields. */
const viewedScopes = (told: readonly ToldThroughViews[]) => ({
  throughView: new Map(
    told.map(({ table, readable, named }) => [table.name, tableScopeOf(table, readable, named)])
  ),
  byView: new Map(told.flatMap(listedViewScopes)),
})

/**
 * The reader's model of the tables `html` names a field of. A component bound
 * to a table she may not read at all is withheld whole before the page is
 * drawn (`withheld-component.ts`), but one reading it through a view that
 * admits her is drawn: such a table is judged apart (`throughView`), only
 * where a payload reads it through a view, and by the fields that view lists
 * when it lists any (`byView`).
 */
async function readerModelOf(
  html: string,
  ctx: {
    readonly app: App
    readonly session: SessionInfo | undefined
    readonly read: NonNullable<DataSourceDb['readTableAsCaller']>
  }
): Promise<ReaderFieldModel> {
  const named = (ctx.app.tables ?? []).filter((table) =>
    table.fields.some((field) => html.includes(field.name))
  )
  const read = await Promise.all(
    named.map(async (table) => [table, await ctx.read(ctx.app, table.name, ctx.session)] as const)
  )
  const reader = callerReaderFromSession(ctx.session, ctx.app)
  const namedTo = (table: Table) => writeOnlyNamedTo(table, { app: ctx.app, reader })
  const byTable: ReadonlyMap<string, ReaderFieldScope> = new Map(
    read
      .filter(([, callerTable]) => answersHer(callerTable))
      .map(([table, callerTable]) => [
        table.name,
        tableScopeOf(table, readOnSomeRecord(table, callerTable), namedTo(table)),
      ])
  )
  const viewed = viewedScopes(
    read
      .filter(([, callerTable]) => !answersHer(callerTable))
      .map(([table, callerTable]) => ({
        table,
        readable: fieldsReadThroughViews(ctx.app, ctx.session, { table, callerTable }),
        named: namedTo(table),
      }))
  )
  return {
    byTable,
    ...viewed,
    everywhere: everywhereScope(ctx.app, byTable),
    tableFields: declaredFields(ctx.app),
    // Its forms are drawn as declared (`resolveFormRefReaders`, `formForCaller`).
    ...(servesNoAuthVisitor(ctx.app) && { keepsQuestions: true }),
  }
}

/** An attribute value as React escapes it, and back. */
const decodeAttribute = (value: string): string =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

const encodeAttribute = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

/**
 * An island's props, and the island's name when the host writes it just before
 * them (`data-island="…" data-island-props="…"`, the order every island host
 * renders). A host that orders them otherwise is judged without its name —
 * the stricter walk.
 */
const ISLAND_PROPS_ATTRIBUTE = /(data-island="([^"]*)"\s+)?data-island-props="([^"]*)"/g

/**
 * A form as its author wrote it: one of `forms[]`, or one sending to an
 * endpoint. A form holds no other, so it ends at the first closing tag.
 */
const AUTHORED_FORM =
  /(<form\b[^>]*\sdata-(?:form-name="|action-type="endpoint")[^>]*>[\s\S]*?<\/form>)/

/** `html` with `rewrite` applied outside its authored forms ({@link AUTHORED_FORM}). */
const outsideForms = (html: string, rewrite: (part: string) => string): string =>
  html
    .split(AUTHORED_FORM)
    .map((part, index) => (index % 2 === 1 ? part : rewrite(part)))
    .join('')

/** Every `data-island-props` of `html`, filtered for the reader `model` describes. */
export function scrubIslandPayloads(html: string, model: ReaderFieldModel): string {
  const scrub = (document: string): string =>
    model.keepsQuestions === true ? outsideForms(document, scrubPart) : scrubPart(document)
  const scrubPart = (document: string): string =>
    document.replace(
      ISLAND_PROPS_ATTRIBUTE,
      (attribute, host: string | undefined, island: string | undefined, encoded: string) => {
        const parsed = parseJsonText(decodeAttribute(encoded))
        if (parsed === undefined) return attribute
        const filtered = islandPropsForReader(parsed, model, scrub, island)
        return filtered === parsed
          ? attribute
          : `${host ?? ''}data-island-props="${encodeAttribute(JSON.stringify(filtered))}"`
      }
    )
  return scrub(html)
}

/**
 * The page `html` as the caller holding `session` may be served it — see the
 * module header. The same string back when nothing on it names a field she
 * may not read.
 */
export async function pagePayloadForReader(
  html: string,
  ctx: {
    readonly app: App
    readonly session: SessionInfo | undefined
    readonly db: DataSourceDb | undefined
  }
): Promise<string> {
  const read = tableAnswersFor(ctx.app, ctx.db)
  if (read === undefined || !html.includes('data-island-props=')) return html
  const model = await readerModelOf(html, { app: ctx.app, session: ctx.session, read })
  return hidesNothing(model) ? html : scrubIslandPayloads(html, model)
}
