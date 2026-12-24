/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Turning the DECLARED page into the one this request is about, and deciding
 * whether this caller may see the row it names.
 *
 * Two halves, and they belong together because the second is an argument to the
 * first: `prepareRequestPage` runs the route-bound-table pass and the four
 * `$`-substitution passes, then `resolveCollectionAndFilter` hands
 * `resolveCollectionPage` a row-level read predicate built from the table's own
 * `rowLevelPermissions.read.when`. A slug that resolves to a row this caller
 * cannot read answers exactly as a slug naming no row: the page's own 404, so
 * the status tells her nothing the records API would not.
 *
 * Named for the page shape it resolves; the record-level resolver it calls is
 * `render/resolve/page-collection-resolver.ts`, which is a different question
 * (which ROW does this slug name?) asked one layer down.
 */

import { resolvePageWindow } from '@/domain/models/app/pages/window-props'
import { renderNow } from '@/presentation/render/page/render-clock'
import { resolveActiveMarkers } from '@/presentation/render/resolve/active-marker-resolver'
import { resolvePageAppVars } from '@/presentation/render/resolve/app-vars-resolver'
import { withAvatarUsers } from '@/presentation/render/resolve/avatar-members-binding'
import { linksAndLabelsFor } from '@/presentation/render/resolve/bound-record-links'
import { resolveAddressedDrawerTitle } from '@/presentation/render/resolve/drawer-record-title-resolver'
import { withoutEmptyCommentThreads } from '@/presentation/render/resolve/empty-comment-thread-pass'
import { drawInlineSvgs } from '@/presentation/render/resolve/inline-svg-resolver'
import { resolvePageInvitation } from '@/presentation/render/resolve/invitation-resolver'
import {
  resolvePageItemList,
  type ItemListContext,
} from '@/presentation/render/resolve/item-list-structured-data'
import { withLocalizedRows } from '@/presentation/render/resolve/localized-rows-db'
import {
  resolveCollectionPage,
  withRecordLanguageAddresses,
  type RequestPage,
} from '@/presentation/render/resolve/page-collection-resolver'
import { retryAddressOf } from '@/presentation/render/resolve/read-failure-alert'
import { resolveReaderReferences } from '@/presentation/render/resolve/reader-reference-pass'
import { recordLabelsOf } from '@/presentation/render/resolve/record-display-labels'
import { resolvePickerStartingLinks } from '@/presentation/render/resolve/record-picker-starting-links'
import {
  callerRecordGateOf,
  readRowsForCaller,
  type CallerRowsQuery,
} from '@/presentation/render/resolve/record-read-gate'
import { resolveRouteBoundForms } from '@/presentation/render/resolve/route-bound-form-resolver'
import { resolveRouteBoundTables } from '@/presentation/render/resolve/route-bound-table-resolver'
import { resolvePageRouteParams } from '@/presentation/render/resolve/route-param-props-resolver'
import { type RowLevelReadCheck } from '@/presentation/render/resolve/row-rule-read-check'
import {
  stampLinkExpired,
  stampSessionEnded,
} from '@/presentation/render/resolve/session-ended-stamp'
import { resolvePageSigning } from '@/presentation/render/resolve/signing-context-resolver'
import { translateReferencedKeys } from '@/presentation/render/resolve/translated-references-resolver'
import { resolvePageTwoFactorAttempt } from '@/presentation/render/resolve/two-factor-attempt-resolver'
import { readViewerRowIds } from '@/presentation/render/resolve/viewer-own-rows'
import { resolvePageWindowProps } from '@/presentation/render/resolve/window-props-resolver'
import { resolveSidebarState } from '../resolve/sidebar-state-resolver'
import { withAddressedPanelsOnly } from './closed-tab-panels'
import { collectionAttachments } from './collection-attachments'
import { withListedFilter } from './collection-listed-filter'
import { resolvePageLanguage } from './page-lang-resolver'
import { definedOnly, resolveAndFilterPage } from './page-row-scope-resolver'
import type {
  ReadEndpointRows,
  ReadEndpointRecord,
} from '@/application/ports/services/page-endpoint-reads'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { CallerCapability } from '@/domain/models/app/pages/components/visibility'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'
import type { CollectionViewerRowsReader } from '@/presentation/render/resolve/page-collection-prevnext'

/**
 * Turn the DECLARED page into the one this request is actually about.
 *
 * Five passes, and the order between the first and the rest is load-bearing.
 *
 *  - **P7** binds a grid to the table the URL names and derives that table's
 *    columns, then a grid's answer columns from the form it names. It runs FIRST because the generic `$param` pass below would erase
 *    the very reference its 404 decision depends on: after substitution a
 *    route-bound table is indistinguishable from a literal one.
 *  - **P4 / G1 / P11 / P8** then substitute the declared `$query.<name>`
 *    values, the serving app's own `$app.*` facts, the resolved `$window.*`
 *    instants and the matched `$param.<name>` segments — so all four are usable
 *    anywhere a string is: a data-source filter, a `system.query` value or an
 *    action URL the resolution below is about to read, a set of island props it
 *    is about to serialise, a breadcrumb root label derived further down.
 *
 * The window is resolved ONCE, against a single reading of the server clock
 * (`renderNow()`, which `SOVRIUM_DEV_CLOCK` pins on a development server). A page whose
 * panels each read the clock would drift their windows apart by however long
 * the render took, and a surface reporting two periods at once invites the
 * operator to compare them.
 *
 * `'not-found'` is P7's answer to a segment naming no declared table: "this
 * table does not exist" and "this table is empty" must not look the same.
 */
function prepareRequestPage(input: {
  readonly matchedPage: Page
  readonly app: App
  readonly routeParams: Readonly<Record<string, string>>
  readonly session: SessionInfo | undefined
  /** The language the page is served in, which a route-bound grid's label speaks. */
  readonly lang: string
  readonly requestQuery?: Readonly<Record<string, string>>
  readonly hostApp?: App
  readonly requestOrigin?: string
  readonly basePath?: string
  readonly engineVersion?: string
  readonly requestPath?: string
  readonly callerCapabilities?: readonly CallerCapability[]
  /** A specimen's sample address: a route-bound table or form may name nothing declared. */
  readonly sampleAddress?: boolean
}): Page | 'not-found' {
  const {
    matchedPage,
    app,
    routeParams,
    session,
    lang,
    requestQuery,
    hostApp,
    requestOrigin,
    basePath,
    engineVersion,
    requestPath,
  } = input
  const request = { routeParams, session, lang, admitUndeclared: input.sampleAddress === true }
  const boundTables = resolveRouteBoundTables(matchedPage, app, { ...request, hostApp })
  if (boundTables === 'not-found') return 'not-found'
  // Answer columns come from the forms the admin API serves: a mount's host's.
  const { callerCapabilities } = input
  const formsRequest = { ...request, app: hostApp ?? app, callerCapabilities }
  const routeBound = resolveRouteBoundForms(boundTables, formsRequest)
  if (routeBound === 'not-found') return 'not-found'

  // R3 runs LAST, and that ordering is the whole primitive: `activeWhen.value`
  // is normally a `$`-reference, and the comparison is between LITERALS. Only
  // after the four substitution passes above — each of which walks every string
  // leaf, `activeWhen.value` included — is there anything to compare.
  return resolveActiveMarkers(
    resolvePageRouteParams(
      resolvePageWindowProps(
        resolvePageAppVars(
          // The query substitution, around which an addressed tab set is
          // marked (while `defaultTab` is still a binding) and its closed
          // panels emptied (once it names the open one): they are not read.
          withAddressedPanelsOnly(routeBound, requestQuery, app.components, session),
          hostApp ?? app,
          requestOrigin,
          { basePath, engineVersion, ...(requestPath !== undefined ? { path: requestPath } : {}) }
        ),
        resolvePageWindow(matchedPage.window, requestQuery, renderNow().getTime())
      ),
      routeParams
    )
  )
}

/**
 * The per-request context `resolveCollectionAndFilter` needs: a NAMED interface,
 * as its sibling {@link ResolveAndFilterInput}, so its members do not count
 * against the function's own line cap.
 */
interface ResolveCollectionAndFilterInput {
  readonly matchedPage: Page
  readonly app: App
  readonly routeParams: Readonly<Record<string, string>>
  readonly session: SessionInfo | undefined
  readonly cookies: Readonly<Record<string, string>> | undefined
  readonly db: DataSourceDb
  readonly previewMode: boolean
  /** P9: the host page's active language, forwarded to `resolveAndFilterPage`. */
  readonly detectedLanguage?: string
  /** [internal ref]: the host request query, forwarded to `resolveAndFilterPage`. */
  readonly requestQuery?: Readonly<Record<string, string>>
  /** The `/:lang/` URL-prefix locale, when present. */
  readonly urlLanguage?: string
  /** G1: the app whose own `$app.*` facts the page reads (a mount's host app). */
  readonly hostApp?: App
  /** G1: the request origin, the one `$app.*` fact only a request can answer. */
  readonly requestOrigin?: string
  /** G1: the base this app is SERVED at (`$app.basePath`): `''` at the site root, a mount's base. */
  readonly basePath?: string
  /** G1: the SOVRIUM ENGINE's version (`$app.engineVersion`), a process constant, never config. */
  readonly engineVersion?: string
  /** The path the visitor asked for (`$app.path`), decoded, without its query string. */
  readonly requestPath?: string
  /** P9: server-side reader for a SYSTEM-backed select option source. */
  readonly fetchSystemRows?: ReadEndpointRows
  /** server-side reader for a page-level `{ system }` record binding. */
  readonly fetchSystemRecord?: ReadEndpointRecord
  /**
   * P10/mount: the caller's resolved powers. A mounted console renders
   * session-less, so without this the capability gates are inert there — see
   * `holdsCapability` (`visibility-filter.ts`).
   */
  readonly callerCapabilities?: readonly CallerCapability[]
  /**
   * A specimen's sample address (see `renderPageByPath`'s `sampleAddress`): its
   * route-bound tables and forms, and its collection filter, are not asked.
   */
  readonly sampleAddress?: boolean
}

/**
 * The passes reading the request itself: a signing page's `$signing`, the
 * page's invitation, its code forms, then its sign-in forms when a refused
 * session or a refused magic link sent the reader here.
 */
const resolveRequestBoundPasses = async (input: ResolveCollectionAndFilterInput): Promise<Page> =>
  stampLinkExpired(
    stampSessionEnded(
      await resolvePageTwoFactorAttempt(
        await resolvePageInvitation(resolvePageSigning(input.matchedPage, input), input),
        input
      ),
      input.requestQuery
    ),
    input.requestQuery
  )

/**
 * A resolved page's closing passes: its `itemList` rows, then a drawing, last:
 * every row exists by then, and no later pass substitutes a token into a string.
 */
const finishedPage = async <T extends Page | object | undefined>(
  page: T,
  written: Page,
  context: Parameters<typeof withoutEmptyCommentThreads>[1] & ItemListContext
): Promise<T> =>
  drawInlineSvgs(
    await resolvePageItemList(await withoutEmptyCommentThreads(page, context), context),
    written,
    context.db.readPublicFile
  )

/** A request's page, resolved: `undefined` is its 404, `unauthorized` a guarded data source. */
type ResolvedRequestPage = RequestPage | { readonly unauthorized: true } | undefined

type FinishRequestPage = (page: Page) => Promise<ResolvedRequestPage>
type FromHeadPhase<R> = (bound: Page, finish: FinishRequestPage) => Promise<R>

/** The page finished in one piece, as it was bound. */
const finishWhole = <R>(bound: Page, finish: FinishRequestPage) => finish(bound) as Promise<R>

/**
 * The collection-page resolver, then the component pipeline. `from` is handed
 * the page once its head phase is done (its own record bound) and the step
 * finishing it: whole by default, or in sections (`page-sections.ts`).
 */
export async function resolveCollectionAndFilter<R = ResolvedRequestPage>(
  input: ResolveCollectionAndFilterInput,
  from: FromHeadPhase<R> = finishWhole
): Promise<R | undefined> {
  // `detectedLanguage` and `requestQuery` pass on to `resolveAndFilterPage`.
  const { app, routeParams, session, cookies, previewMode, detectedLanguage, requestQuery } = input
  // P7 then the four `$`-reference passes, in one step — see
  // `prepareRequestPage`. `'not-found'` is the route-bound-table 404.
  const invited = await resolveRequestBoundPasses(input)
  // The page's served language, resolved ONCE: a route-bound grid's label
  // speaks it, and it rides on `db` to every `$record.` text site.
  const { lang } = resolvePageLanguage(invited, app.languages, detectedLanguage, input.urlLanguage)
  const translated = translateReferencedKeys(invited, lang, app.languages)
  const prepared = prepareRequestPage({ ...input, matchedPage: translated, lang })
  if (prepared === 'not-found') return undefined
  // The reader's references, made concrete on the template before any record is read.
  const matchedPage = resolveSidebarState(resolveReaderReferences(prepared, session), cookies)
  const recordText = { locale: lang, tables: app.tables, languages: app.languages }
  const db = withLocalizedRows({ ...input.db, recordText }, app, lang)
  // Editorial preview (`previewMode`, editorial sessions only) bypasses
  // `collection.filter` to show drafts at their URL. An unreadable row answers as
  // a missing one (`collectionReadGateOf`); attachment tokens are addresses.
  const collectionPage = collectionAttachments(matchedPage, app, db).page
  const unfiltered = previewMode === true || input.sampleAddress === true
  const collectionResolution = await resolveCollectionPage(collectionPage, routeParams, db, {
    // A specimen's sample record is drawn whatever the collection filter says of
    // it: `sampleAddress` is set only by a specimen render, which reads the
    // synthetic sample db as the sample person, never a visitor's request.
    bypassFilter: unfiltered,
    ...collectionGateOf(matchedPage, { app, session, db }, unfiltered),
  })
  if (['not-found', 'permission-blocked'].includes(collectionResolution.kind)) return undefined
  // A sheet the address opens is named by its record, a picker's starting records by theirs.
  const rawPage = await resolvePickerStartingLinks(
    await resolveAddressedDrawerTitle(
      collectionResolution.kind === 'match' ? collectionResolution.page : matchedPage,
      { app, session, db, requestQuery, lang }
    ),
    { app, session, db }
  )
  // The record, for an embedded form's `inlinePrefill` `$record.*` (`single` is the parent's).
  const collectionRecord =
    collectionResolution.kind === 'match' ? collectionResolution.record : undefined
  // Then a `hideWhenEmpty` thread with no comment, for a reader who cannot start it, is not drawn.
  const [{ fetchSystemRows, fetchSystemRecord }, { hostApp, callerCapabilities }] = [input, input]
  const request = {
    ...{ rawPage, app, routeParams, session, cookies, db },
    // `definedOnly`: one spread per optional member would each cost a branch.
    ...definedOnly({
      collectionRecord,
      detectedLanguage,
      requestQuery,
      ...{ fetchSystemRows, fetchSystemRecord, hostApp, callerCapabilities },
      retryAddress: input.requestPath && retryAddressOf(input.requestPath, requestQuery),
    }),
    urlLanguage: input.urlLanguage,
  }
  return resolveAndFilterPage(request, (bound, finish) =>
    from(bound, async (page) =>
      withRecordLanguageAddresses(
        await finishedPage(await finish(page), input.matchedPage, { ...input, app, session, db }),
        collectionResolution
      )
    )
  )
}

/**
 * The records API's three read gates, as the option bag `resolveCollectionPage`
 * applies to the collection record — asked through the one gate every record a
 * page resolves answers (`callerRecordGateOf`, `record-read-gate.ts`):
 *
 *  1. **table read** refused — the visitor may read no row of this table, so
 *     every slug answers `refuseRecord` (404, S1). The page's own `access` does
 *     not stand in for it: a public page over a table the visitor may not read
 *     printed the whole row, where the records API gives them nothing. An
 *     anonymous visitor on a table whose rows are scoped to the signed-in
 *     person is refused the same way, rather than every row answering "access
 *     denied" — which would confirm each slug exists.
 *  2. **row-level read** — the predicate whose `false` answers the slug as a
 *     missing row's 404.
 *  3. **field read** — `projectRecord`, the record less its unreadable columns,
 *     applied before any `$record.*` or `$collection.*` token is substituted.
 *
 * `readRows` reads the collection's `$collection.previous` / `.next` neighbours
 * through the records gate as well (`readRowsForCaller`). An empty bag when the
 * page is not a collection page.
 */
function collectionReadGateOf(
  page: Page,
  app: App,
  session: SessionInfo | undefined,
  db: DataSourceDb
): {
  readonly refuseRecord?: true
  readonly rowLevelReadCheck?: RowLevelReadCheck
  readonly projectRecord?: (
    record: Readonly<Record<string, unknown>>
  ) => Promise<Readonly<Record<string, unknown>>>
  readonly readRows?: (query: CallerRowsQuery) => Promise<readonly Record<string, unknown>[]>
  readonly readViewerRows?: CollectionViewerRowsReader
  readonly fillFromRecord?: (
    components: Page['components'],
    record: Readonly<Record<string, unknown>>
  ) => Promise<Page['components']>
} {
  if (page.collection === undefined) return {}
  const tableName = page.collection.table
  const gate = callerRecordGateOf({ app, tableName, session, db })
  if (gate.kind === 'refused') return { refuseRecord: true }
  const { address } = collectionAttachments(page, app, db)
  const labelled = linksAndLabelsFor({ app, session, db, tableName })
  return {
    // Its many-to-many links and its labels, as the records API reads it for her.
    projectRecord: async (record) => labelled(await address(await gate.project(record))),
    ...(gate.rowCheck !== undefined ? { rowLevelReadCheck: gate.rowCheck } : {}),
    readRows: async (query) =>
      (await readRowsForCaller({ app, tableName, session, db, query })).rows,
    // `$collection.resume`: the reader's own rows, through their table's read gate.
    readViewerRows: (lookup) => readViewerRowIds(lookup, { app, session, db }),
    // An avatar group's `users`: the people the record names, by the names she may read.
    fillFromRecord: async (components, record) =>
      withAvatarUsers(components, recordLabelsOf(record)),
  }
}

/** The read gate a collection record passes, as `collectionReadGateOf` builds it. */
type CollectionReadGate = ReturnType<typeof collectionReadGateOf>

/** The collection's read gate; its filter judged as her list judges it, unless previewed. */
const collectionGateOf = (
  page: Page,
  ctx: { readonly app: App; readonly session: SessionInfo | undefined; readonly db: DataSourceDb },
  previewMode: boolean | undefined
): CollectionReadGate & { readonly linksJudged?: true } => {
  const gate = collectionReadGateOf(page, ctx.app, ctx.session, ctx.db)
  return previewMode === true ? gate : withListedFilter(gate, { page, ...ctx })
}
