/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'
import type { ReadOrganizationFacts } from '@/application/ports/contracts/organization-facts'
import type { ReadAnsweredForms } from '@/application/ports/repositories/forms/form-submission-repository'
import type { DataSourceQueryOptions } from '@/application/ports/repositories/tables/data-source-repository'
import type { ReadReadPosition } from '@/application/ports/repositories/tables/read-state-repository'
import type { LookupReadMask } from '@/application/ports/repositories/tables/table-repository'
import type { BoundRecordOperator } from '@/application/ports/services/bound-record-operator'
import type { ReadOrganizationPages } from '@/application/ports/services/organization-pages-reader'
import type { ReadOutsideRows } from '@/application/ports/services/outside-rows-reader'
import type {
  PlannedReadMade,
  ReadEndpointAnswer,
  ReadEndpointPage,
} from '@/application/ports/services/page-endpoint-reads'
import type { PageAnswerRequests } from '@/application/ports/services/page-regions'
import type { SpecimenSeed } from '@/application/ports/services/specimen-seed'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { ViewerIdentity } from '@/domain/models/app/pages/component-session-visibility-service'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { CallerCapability } from '@/domain/models/app/pages/components/visibility'
import type { SigningPage } from '@/domain/models/app/signatures/signing-page-service'
import type { CallerFieldReader } from '@/domain/models/app/tables/field-read-filter-service'
import type { RowRuleReader } from '@/domain/models/app/tables/reader-row-rule-service'
import type { CurrentUserContext } from '@/domain/models/app/tables/row-level-evaluator-service'
import type {
  RowGrants,
  RowReadAdmission,
} from '@/domain/models/app/tables/row-read-admission-service'

/** Result of rendering a page, including access control outcomes */
export type PageRenderResult =
  | string
  | undefined
  | { readonly redirect: string; readonly signIn?: true } // `signIn`: an access rule's way to sign in
  | { readonly error: string }
  | { readonly unauthorized: true }

/**
 * A table as ONE caller may see it, in the shapes the table API answers her: the
 * views `GET /api/tables/:t/views` lists her (each naming only fields she may
 * read), and the map `GET /api/tables/:t/permissions` answers her (`undefined`
 * where that route refuses her).
 */
export type CallerTableView = {
  readonly views: readonly unknown[]
  readonly permissionMap:
    | {
        readonly table: {
          readonly read: boolean
          readonly create: boolean
          readonly update: boolean
          readonly delete: boolean
        }
        readonly fields: Readonly<
          Record<string, { readonly read: boolean; readonly write: boolean }>
        >
      }
    | undefined
  /** The named view as `GET /api/tables/:t/views/:v` answers her (`fields` masked, `groupBy`
   * withheld when she may not read a field it groups by), or `undefined` where it refuses her. */
  readonly boundView?:
    { readonly fields?: readonly string[]; readonly groupBy?: unknown } | undefined
  /** The lookups, rollups and counts the records list leaves out of her read, when there are any. */
  readonly refusedValues?: readonly string[]
  /** The fields a role an assignment gives her on a record opens there, beyond her map's. */
  readonly recordRoleFields?: readonly string[]
  /** `true` when the records list admits her no row: a table that does not exist for her. */
  readonly refused?: true
  /** Where she has no permission map and the named view admits her: the fields it serves her. */
  readonly viewFields?: readonly string[]
  /** Where the table API answers her no permission map (`refused`, or a read rule refusing her):
   * the fields her role may read or write by the field rules — what a form offers her, no other. */
  readonly formFields?: readonly string[]
}

/**
 * Read a table of `app` as the caller holding `session` (none: a visitor). Supplied by the
 * route layer, which reaches the table use-cases, so a page reads what the table API answers.
 */
export type ReadTableAsCaller = (
  app: App,
  tableName: string,
  session: SessionInfo | undefined,
  /** One of the table's views, by id or name, whose definition to read as well. */
  view?: string
) => Promise<CallerTableView>

/**
 * The display labels of records a page draws, read in ONE pass, as the records
 * API answers the caller holding `session` (none: a visitor), keyed by field: a
 * person by name, a linked record by its display field; per record, in order.
 */
export type ReadRecordLabels = (
  app: App,
  tableName: string,
  records: readonly Readonly<Record<string, unknown>>[],
  session: SessionInfo | undefined
) => Promise<readonly (Readonly<Record<string, string | readonly string[]>> | undefined)[]>

/**
 * The context `tableName`'s row-level rule judges `reader` by (none: a visitor), as the records API
 * loads it: her assignments, and the ids each `contains` or relationship leaf admits; once per table.
 */
export type LoadRowRuleContext = (
  app: App,
  tableName: string,
  reader: RowRuleReader | undefined
) => Promise<CurrentUserContext>

/**
 * The rows of `tableName` the records list admits the caller holding `session` (none: a visitor),
 * the grants admitting them, and `asRead`: stored rows as the records API serves them to her.
 */
export type ReadReaderRows = (
  app: App,
  tableName: string,
  session: SessionInfo | undefined
) => Promise<{ readonly admission: RowReadAdmission; readonly grants: RowGrants } & AsRead>
type AsRead = { readonly asRead?: (rows: StoredRows) => Promise<StoredRows> }
type StoredRows = readonly Readonly<Record<string, unknown>>[]

/**
 * The lookups and counts of `tableName` a query reads as the records list does for the caller
 * holding `session` (none: a visitor): its masks, so a server-drawn list keeps exactly her rows.
 */
export type ReadQueryMasks = (
  app: App,
  tableName: string,
  session: SessionInfo | undefined,
  query: { readonly filter?: readonly DataFilter[]; readonly sort?: readonly DataSort[] }
) => Promise<readonly LookupReadMask[]>

/**
 * Sign a download address for one stored file, for the caller of this request:
 * `scope: 'record'` — the file is an attachment of a record the page has
 * already read for her, so the record's own gates have answered; `'bucket'` —
 * a fixed file the page names, which she may preview only where the bucket's
 * own sign permission admits her. `undefined` where it does not.
 */
export type SignFileUrl = (
  bucket: string,
  key: string,
  scope: 'record' | 'bucket',
  display?: 'inline'
) => Promise<string | undefined>

/** One page of rows of one anonymously readable table of `app`, for the sitemap's record fan-out. */
export type FetchSitemapRecords = (
  tableName: string,
  options: {
    readonly fields: readonly string[]
    readonly filter?: readonly DataFilter[]
    readonly sort: readonly DataSort[]
    readonly pageSize: number
    readonly page: number
    readonly liveOnly: true
    /** The filter's lookups and counts as her list reads them, and her read rule, in SQL. */
    readonly lookupMasks?: readonly LookupReadMask[]
    readonly rowRule?: DataSourceQueryOptions['rowRule']
  },
  app: App
) => Promise<readonly Readonly<Record<string, unknown>>[]>

/** The RSS feed at `feedPath` (default `/feed.xml`); `readQueryMasks` steers it as a signed-out list. */
export type RenderRssFeed = (
  app: App,
  baseUrl: string,
  readQueryMasks?: ReadQueryMasks,
  feedPath?: string
) => Promise<string | undefined>

/**
 * Page renderer port for server-side rendering
 *
 * This interface defines the contract for rendering pages to HTML,
 * allowing the Application layer to remain decoupled from
 * Presentation layer implementations.
 *
 * Use it via Effect Context; each render answers a complete HTML document.
 *
 * @example
 * ```typescript
 * const program = Effect.gen(function* () {
 *   const pageRenderer = yield* PageRenderer
 *
 *   // Render the homepage (a default one when the app declares none)
 *   const homeHtml = pageRenderer.renderPage(app, '/')
 *
 *   // Render error pages
 *   const notFoundHtml = pageRenderer.renderNotFound()
 *   const errorHtml = pageRenderer.renderError()
 *
 *   return { homeHtml, notFoundHtml, errorHtml }
 * })
 * ```
 */
export class PageRenderer extends Context.Service<
  PageRenderer,
  {
    /**
     * Renders any page by path
     *
     * For the homepage ('/'), falls back to a default homepage when no custom page exists.
     *
     * @param app - Validated application data from AppSchema
     * @param path - Page path to render (e.g., '/', '/about')
     * @param detectedLanguage - Optional detected language from Accept-Language header or URL
     * @param session - Optional session info for access control decisions
     * @returns Complete HTML document as string, or undefined if page not found
     */
    readonly renderPage: (
      app: App,
      path: string,
      requestContext?: {
        readonly detectedLanguage?: string
        readonly session?: SessionInfo
        readonly cookies?: Readonly<Record<string, string>>
        /**
         * Preview mode: with an editorial session (`admin`, `editor`), `collection.filter`
         * is bypassed so a draft previews at its URL; anyone else sees the same 404.
         */
        readonly previewMode?: boolean
        /** A file's text under the app's public directory; absent, an `inlineSvg` falls back to `<img>`. */
        readonly readPublicFile?: (path: string) => Promise<string | undefined>
        /**
         * The `/:lang/` URL-prefix locale.
         *
         * Kept separate from `detectedLanguage` — which also carries the browser
         * `Accept-Language` guess — because only a locale the visitor asked for
         * BY URL outranks a page's own `meta.lang`.
         */
        readonly urlLanguage?: string
        /**
         * The scheme + host this request arrived on, which feeds
         * `$app.origin`. Only the live request knows it, so it cannot be a
         * config constant.
         */
        readonly requestOrigin?: string
        /**
         * The app whose OWN facts `$app.*` prints, when that is not the app
         * being rendered. A mounted embedded app renders its own preset pages
         * while the name, version and brand it must show are the OPERATOR's —
         * a fact the preset config cannot contain.
         */
        readonly hostApp?: App
        /**
         * The mount base every derived breadcrumb href hangs off. A mounted
         * page is rendered against a path already stripped of the base, so
         * without this every derived crumb would link OUT of the mount.
         */
        readonly basePath?: string
        /**
         * The renderer's server-side rows reader — the only way
         * `page.redirectToFirst` can learn the first row of a list that is a
         * READ ENDPOINT rather than a table. Its absence is INDISTINGUISHABLE from
         * an empty collection, so a funnel holding a request must pass it.
         */
        readonly fetchSystemRows?: (
          endpoint: string,
          rowsKey: string
        ) => Promise<readonly Record<string, unknown>[]>
        readonly fetchSystemPage?: ReadEndpointPage // with the total: a view-bound list's first page
        readonly fetchSystemAnswer?: ReadEndpointAnswer // a read's whole answer: a KPI's aggregate
        readonly plannedReadMade?: PlannedReadMade // the planned reads it may draw from (`page-endpoint-reads.ts`)
        readonly readInTurn?: <T>(read: () => Promise<T>) => Promise<T> // a data read, in the width
        readonly sections?: PageAnswerRequests['sections'] // sent in parts (`page-sections.ts`)
        readonly regions?: PageAnswerRequests['regions'] // some regions alone (`page-regions.ts`)
        /**
         * The SINGLE-RECORD sibling, for a page-level `{ system }`
         * binding.
         *
         * Its absence is NOT indistinguishable from a missing record, and the
         * asymmetry with the rows reader above is deliberate: absent, the page
         * falls back to the client-side enhancer marker, because a render with
         * no request has no caller whose 404 it could be. A fetcher that IS
         * present and answers `undefined` means the opposite — a caller who
         * exists and for whom the record does not — and that is the page's 404.
         */
        readonly fetchSystemRecord?: (
          endpoint: string,
          recordKey: string | undefined
        ) => Promise<Readonly<Record<string, unknown>> | undefined>
        /**
         * The caller's resolved POWERS, when the route layer knows
         * them and the renderer does not.
         *
         * A mounted embedded app renders SESSION-LESS on purpose — a session
         * would switch on page `access`, `visibility.roles`, `$user.*` and
         * row-level filtering across every mounted surface at once — so the
         * powers the mount already resolved travel instead: without them
         * `visibility.capability` and an action column's `capability` are inert
         * there, hiding the affordance from the administrator it was written
         * for. A capability set cannot be read as a role or reach a row filter.
         */
        readonly callerCapabilities?: readonly CallerCapability[]
        /** Who that caller is: a `$user.id` / `$user.email` condition and `when: authenticated`, only. */
        readonly viewerIdentity?: ViewerIdentity | undefined
        /**
         * The mounted console caller's role and groups, for the one question a
         * session-less render cannot otherwise answer: which of a table's
         * fields her record sheet may show and edit. Narrow on purpose, as
         * `callerCapabilities` is: it reaches the record sheet's field access
         * and nothing else.
         */
        readonly callerFieldReader?: CallerFieldReader | undefined
        /**
         * The table API's own answer to "what may this caller see of this
         * table?", for the payload a data-table grid hands its reader (its
         * views, its permission map, its field list). Absent, a grid keeps
         * every view and field the table declares and carries no permissions.
         */
        readonly readTableAsCaller?: ReadTableAsCaller
        readonly readOutsideRows?: ReadOutsideRows // the rows of a table in an outside database
        readonly readRecordLabels?: ReadRecordLabels // a person's name, a linked record's
        readonly loadRowRuleContext?: LoadRowRuleContext // for the rows a page judges in memory
        readonly askedAddress?: string // path and query as asked, on an app serving organisations
        readonly readOrganizationPages?: ReadOrganizationPages // her organisations, for the pages to choose or open one
        readonly readReadPosition?: ReadReadPosition // a conversation's New marker
        readonly readAnsweredForms?: ReadAnsweredForms // an embed's "already answered" notice
        readonly readOrganizationFacts?: ReadOrganizationFacts // what the organisation blocks draw
        readonly readReaderRows?: ReadReaderRows // the rows the records list admits this caller
        readonly readQueryMasks?: ReadQueryMasks // the list's masks of a query's lookups and counts
        readonly signFileUrl?: SignFileUrl // the signer a `file-preview` draws its file through
        readonly readSigningPage?: () => SigningPage | undefined // a flow's signing page, as its gate admitted it
        readonly boundRecordOperator?: BoundRecordOperator // a mounted page's record, read for its operator
        readonly unlockedReadPasswords?: ReadonlySet<string> // table passwords she typed on a page
        readonly reach?: OrganizationReach | undefined // absent, what its `session` reaches in the app
        /**
         * The request's query string, by key: an invitation page reads its
         * token here, and `$query.*` tokens read the page's declared keys.
         */
        readonly requestQuery?: Readonly<Record<string, string>>
        /**
         * Render a design-system SPECIMEN: every reader answers a sample
         * synthesised from config (no record, invitation, sign-in or history of
         * the instance is read), every caller-scoped reader above is dropped,
         * and no island is mounted, so the document is a picture of the
         * template in its main state rather than a live page. It is drawn at
         * the specimen instant (`SPECIMEN_INSTANT`), or at `drawnAt` when given,
         * whatever the clock says.
         */
        readonly specimen?: boolean
        /** With `specimen`: draw from these seeded rows, as this account, not the sample. */
        readonly specimenSeed?: SpecimenSeed
        /**
         * The instant every clock read of the render answers, for a drawing
         * that must not depend on when it was made. Absent, a page reads the
         * server's clock.
         */
        readonly drawnAt?: Readonly<Date>
      }
    ) => PageRenderResult | Promise<PageRenderResult>

    /**
     * Renders the 404 Not Found page, drawn for `session` as `/404` itself is drawn
     * @param app - Optional validated application data (for custom 404 pages)
     * @param detectedLanguage - Optional detected language
     * @returns Complete HTML document as string with 404 error message
     */
    readonly renderNotFound: (
      app?: App,
      detectedLanguage?: string,
      requestPath?: string,
      session?: SessionInfo
    ) => string | Promise<string>

    /**
     * Renders the 500 Internal Server Error page
     *
     * @param app - Optional validated application data (for custom 500 pages)
     * @param detectedLanguage - Optional detected language
     * @returns Complete HTML document as string with error message
     */
    readonly renderError: (
      app?: App,
      detectedLanguage?: string,
      requestId?: string
    ) => string | Promise<string>

    /**
     * Render the RSS 2.0 feed XML served at the requested address, for the
     * first PUBLIC page publishing there (its `rss.path`, else `/feed.xml`).
     * `undefined` when none does (the route answers 404). The `baseUrl` is the
     * request's absolute origin (eg. `http://localhost:3000`); per-item links
     * and the channel `<atom:link rel="self">` are built relative to it.
     */
    readonly renderRssFeed: RenderRssFeed
    /** Row reader behind the sitemap's record fan-out. */
    readonly fetchSitemapRecords: FetchSitemapRecords
  }
>()('PageRenderer') {}
