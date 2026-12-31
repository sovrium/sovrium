/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { deserialize, serialize } from 'node:v8'
import { Context, Effect, Layer, Tracer } from 'effect'
import { PageRenderer, type ReadQueryMasks } from '@/application/ports/services/page-renderer'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import {
  reachKeyOf,
  reachOfNobody,
  reachOfSession,
} from '@/domain/models/app/auth/organization-reach-service'
import { SPECIMEN_INSTANT } from '@/domain/models/app/pages/specimen-sample-service'
import {
  resolveClientRuntimePreloads,
  resolveClientScriptPaths,
} from '@/infrastructure/assets/client-entries'
import { getSovriumVersion } from '@/infrastructure/process/version'
import { keptPageRowsOfRequest } from '@/infrastructure/server/cache/kept-reads-scope'
import { buildIslands } from '@/infrastructure/server/route-setup/island-assets'
import {
  timedPageReader,
  timeServerTimingPhase,
} from '@/infrastructure/telemetry/server-timing-tracer'
import {
  overlaidReader,
  pageDataReaderFor,
  withReadsInTurn,
  type ReadInTurn,
} from '@/presentation/render/page/page-data-reader'
import { atRenderInstant } from '@/presentation/render/page/render-clock'
import { withRenderEnv } from '@/presentation/render/page/render-env'
import { renderErrorPage, renderNotFoundPage } from '@/presentation/render/page/render-error-pages'
import { renderPage } from '@/presentation/render/page/render-page'
import { renderRssFeed } from '@/presentation/render/page/render-rss-feed'
import { asSpecimenDrawing } from '@/presentation/render/page/specimen-drawing'
import { type OutsideReadingDb } from '@/presentation/render/resolve/outside-rows-guard'
import {
  specimenDbOf,
  specimenSessionOf,
  specimenSystemRows,
} from '@/presentation/render/resolve/specimen-sample-db'
import { pageDataSourceDb } from './page-data-source-layer'
import type { KeptPageRead, KeptRowsCodec } from '@/application/ports/services/read-set-cache'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/**
 * Live implementation of PageRenderer using React SSR
 *
 * This Layer provides production page rendering logic,
 * wrapping the presentation layer rendering functions in an
 * Effect Context service.
 *
 * Located in Infrastructure layer because Effect Layer "Live"
 * implementations are adapters (ports/adapters pattern).
 * Infrastructure adapters CAN depend on presentation utilities
 * for rendering logic.
 *
 * @example
 * ```typescript
 * // Provide PageRendererLive to use cases
 * const program = startServer(appConfig).pipe(
 *   Effect.provide(PageRendererLive)
 * )
 * ```
 */
/** What a route hands a render: everything it knows of the request and its caller. */
type RenderRequestContext = Parameters<PageRenderer['Service']['renderPage']>[2]

/** Only the readers the route supplied: an absent one keeps the adapter's own. */
const suppliedOnly = (readers: Partial<OutsideReadingDb>): Partial<OutsideReadingDb> =>
  Object.fromEntries(Object.entries(readers).filter(([, reader]) => reader !== undefined))

/**
 * What draws a page's planned reads, which its context keeps too: a view-bound
 * list reads its first page and total through the view's own route, a KPI its
 * figure from the aggregate its island asks, and a read the budget did not
 * admit is drawn loading.
 */
const plannedReadersOf = ({
  fetchSystemPage,
  fetchSystemAnswer,
  plannedReadMade,
}: NonNullable<RenderRequestContext>): Partial<OutsideReadingDb> => ({
  fetchSystemPage,
  fetchSystemAnswer,
  plannedReadMade,
})

/**
 * A render's request context, its caller's own readers taken out and folded
 * onto `db`. The route's table reader travels on `db`, beside the other readers
 * the data-source pass is handed, so it reaches every grid that pass stamps
 * without a parameter threaded through each page stage — and so does the
 * mounted console caller's field reader, which her record sheet reads.
 */
export const splitCallerReaders = (db: DataSourceDb, requestContext: RenderRequestContext) => {
  const {
    readTableAsCaller,
    readOutsideRows,
    callerFieldReader,
    viewerIdentity,
    readRecordLabels,
    readReadPosition,
    readOrganizationPages,
    readAnsweredForms,
    readOrganizationFacts,
    loadRowRuleContext,
    readReaderRows,
    readQueryMasks,
    signFileUrl,
    readPublicFile,
    readSigningPage,
    boundRecordOperator,
    unlockedReadPasswords,
    specimen,
    specimenSeed,
    drawnAt,
    readInTurn,
    reach: _reach,
    ...context
  } = requestContext ?? {}
  const readers: Partial<OutsideReadingDb> = {
    ...plannedReadersOf(requestContext ?? {}),
    readTableAsCaller,
    readOutsideRows,
    callerFieldReader,
    viewerIdentity,
    readRecordLabels,
    readReadPosition,
    readOrganizationPages,
    readAnsweredForms,
    readOrganizationFacts,
    loadRowRuleContext,
    readReaderRows,
    readQueryMasks,
    signFileUrl,
    readPublicFile,
    readSigningPage,
    boundRecordOperator,
    unlockedReadPasswords,
  }
  const callerDb: DataSourceDb = { ...db, ...suppliedOnly(readers) }
  return { specimen, specimenSeed, drawnAt, context, callerDb, readPublicFile, readInTurn }
}

/** Whose records a render reads: what its route settled, or its reader's own in the app. */
export const reachOfRender = (app: App, requestContext: RenderRequestContext): OrganizationReach =>
  requestContext?.reach ?? reachOfSession(app, requestContext?.session, 'app')

/** The rows of a page read are kept as the engine serialises a value, so a date stays a date. */
const ROWS_CODEC: KeptRowsCodec = {
  encode: (rows) => serialize(rows).toString('latin1'),
  decode: (text) => deserialize(Buffer.from(text, 'latin1')) as unknown,
}

/**
 * A page's read of a table, through the answers the server of the request
 * being drawn keeps (`kept-reads-scope.ts`). A render outside a request has
 * none, and reads live.
 */
const keepRows = <A>(read: KeptPageRead, rows: () => Promise<A>): Promise<A> => {
  const keep = keptPageRowsOfRequest()
  return keep === undefined ? rows() : keep(read, rows, ROWS_CODEC)
}

/** Who a page is drawn for, and whose records its reads reach. */
interface PageReader {
  readonly session: ReturnType<typeof splitCallerReaders>['context']['session']
  readonly reach: OrganizationReach
}

/**
 * `db` with its three reads of a table (a list, a count, one record) answered
 * from memory when nothing they read has changed since (`kept-answer.ts`), for
 * a signed-in reader. A page drawn for a visitor reads every row it draws: her
 * page is the anonymous page cache's to keep, whole, when it can be kept at
 * all. Every other reader is `db`'s own.
 */
const keepingTableReads = (
  db: DataSourceDb,
  app: Parameters<typeof renderPage>[0],
  { session, reach }: PageReader,
  keep: typeof keepRows
): DataSourceDb => {
  if (session === undefined) return db
  const { userId, role, groups = [], effectiveRoles = [] } = session
  const reader = [userId, role, groups, effectiveRoles, reachKeyOf(reach)]
  const kept =
    (method: string) =>
    <A>(tableName: string, args: readonly unknown[], rows: () => Promise<A>): Promise<A> =>
      keep({ app, reader, method, tableName, args }, rows)
  return {
    ...db,
    fetchRecords: (tableName, options) =>
      kept('fetchRecords')(tableName, [options], () => db.fetchRecords(tableName, options)),
    countRecords: (tableName, filter, options) =>
      kept('countRecords')(tableName, [filter, options], () =>
        db.countRecords(tableName, filter, options)
      ),
    fetchSingleRecord: (tableName, paramField, paramValue, options) =>
      kept('fetchSingleRecord')(tableName, [paramField, paramValue, options], () =>
        db.fetchSingleRecord(tableName, paramField, paramValue, options)
      ),
  }
}

/** The adapter reading a feed's lookups and counts as the route's masks say, when it gave any. */
const withQueryMasks = (db: DataSourceDb, readQueryMasks?: ReadQueryMasks): DataSourceDb =>
  readQueryMasks === undefined ? db : { ...db, readQueryMasks }

/**
 * The page's reader as `overlaidReader` builds her, asked once: the first reply
 * summary reads her assignment roles, every later one reuses them.
 */
const overlaidOnce = (
  db: Parameters<typeof overlaidReader>[0],
  session: Parameters<typeof overlaidReader>[1]
) => {
  const read = overlaidReader(db, session)
  const held: { promise?: ReturnType<typeof read> } = {}
  return () => (held.promise ??= read())
}

/**
 * A served page's render, through the one page reader (no outside table, no
 * reply summary for a reader outside its comment readers). The render is timed
 * as the page's render, and every read through that reader as its `data`: the
 * phases of the request's `Server-Timing` header (no-ops off a request).
 */
const renderTimed = (
  app: Parameters<typeof renderPage>[0],
  path: string,
  {
    context,
    callerDb,
    readInTurn,
    reach,
    islandBuilder,
    engineVersion,
  }: {
    readonly reach: OrganizationReach
    readonly context: ReturnType<typeof splitCallerReaders>['context']
    readonly callerDb: DataSourceDb
    readonly readInTurn: ReadInTurn | undefined
    readonly islandBuilder: NonNullable<Parameters<typeof renderPage>[2]>['islandBuilder']
    readonly engineVersion: string
  }
) => {
  // Each direct read takes its place in the request's read width, a kept answer
  // included: no read waiting for its place is ever shared with another request.
  const kept = withReadsInTurn(
    keepingTableReads(callerDb, app, { session: context.session, reach }, keepRows),
    readInTurn
  )
  const guarded = pageDataReaderFor(kept, app, overlaidOnce(kept, context.session))
  const db = timedPageReader(guarded)
  return timeServerTimingPhase('page', () =>
    renderPage(app, path, { ...context, db, islandBuilder, engineVersion })
  )
}

/**
 * A specimen reads nothing of the instance: sample readers (or a seed folder's
 * rows) only, none of the caller's own readers, and the sample person (or the
 * seeded account) as its viewer, at the specimen instant (or the one it is
 * drawn at) rather than at whatever the clock says.
 */
const renderSpecimen = (
  app: App,
  path: string,
  drawing: Pick<
    ReturnType<typeof splitCallerReaders>,
    'context' | 'specimenSeed' | 'drawnAt' | 'readPublicFile'
  > & {
    readonly islandBuilder: NonNullable<Parameters<typeof renderPage>[2]>['islandBuilder']
    readonly engineVersion: string
  }
) => {
  const { context, specimenSeed, drawnAt, readPublicFile, islandBuilder, engineVersion } = drawing
  return atRenderInstant(drawnAt ?? SPECIMEN_INSTANT, () =>
    asSpecimenDrawing(() =>
      renderPage(app, path, {
        ...context,
        session: specimenSessionOf(specimenSeed),
        db: { ...specimenDbOf(app, specimenSeed), readPublicFile },
        fetchSystemRows: specimenSystemRows,
        islandBuilder,
        engineVersion,
        // Nor anything the hosting environment adds around a page: no dev-mode notice.
        devNotice: false,
        // The address is the caller's sample, never a visitor's request.
        sampleAddress: true,
      })
    )
  )
}

/** Run a render in the environment the Layer was built with (`render-env.ts`). */
export const renderingIn =
  (env: ProcessEnvShape) =>
  <T>(render: () => T): T =>
    withRenderEnv(env, render)

export const PageRendererLive = Layer.effect(
  PageRenderer,
  Effect.gen(function* () {
    // The Layer's services, minus the span it happens to be built under: a
    // render's reads belong to no boot span, which would otherwise parent every
    // one of them for the life of the process.
    const services = Context.omit(Tracer.ParentSpan)(yield* Effect.context<never>())
    const dbWithin = yield* pageDataSourceDb(Effect.runPromiseWith(services))
    const islandBuilder = {
      buildIslands,
      clientScriptPaths: resolveClientScriptPaths,
      clientRuntimePreloads: resolveClientRuntimePreloads,
    }
    // `$app.engineVersion` — the engine's OWN version, read ONCE while this
    // Layer is built (before the listener binds) and handed to every render.
    //
    // It is injected HERE rather than threaded from the two route funnels for
    // the reason it is a process constant: a value that cannot vary per request
    // should not travel on one, and the two funnels that would each have to
    // carry it are exactly the pair that has already diverged once over an
    // optional render input. Injecting it beside `db` and `islandBuilder` also
    // keeps `presentation/render/**` free of any `@/infrastructure/process`
    // import — it receives a string and asks no questions about where a version
    // comes from.
    // effect-promise: total -- `getSovriumVersion` falls back to the build-time define and wraps its `package.json` read in a try/catch, so it always resolves a string.
    const engineVersion = yield* Effect.promise(() => getSovriumVersion())
    // The environment every render reads its operator tuning from — the time
    // zone, the capabilities the deployment serves, the published origin —
    // bound around each render (`render-env.ts`) rather than read ambiently.
    const inEnv = renderingIn(yield* ProcessEnv)

    return {
      renderPage: (app, path, requestContext) =>
        inEnv(() => {
          const reach = reachOfRender(app, requestContext)
          const { specimen, specimenSeed, drawnAt, context, callerDb, readPublicFile, readInTurn } =
            splitCallerReaders(dbWithin(reach), requestContext)
          if (specimen === true) {
            return renderSpecimen(app, path, {
              ...{ context, specimenSeed, drawnAt, readPublicFile },
              ...{ islandBuilder, engineVersion },
            })
          }
          const render = () =>
            renderTimed(app, path, {
              ...{ context, callerDb, readInTurn, reach },
              ...{ islandBuilder, engineVersion },
            })
          return drawnAt === undefined ? render() : atRenderInstant(drawnAt, render)
        }),
      // The `/404` page is a page: it gets the same process facts a page render
      // does, so `$app.engineVersion` resolves and `$session.*` text is filled.
      renderNotFound: (app, detectedLanguage, requestPath, session) =>
        inEnv(() => {
          // With no app there is no organisation either.
          const db = dbWithin(reachOfSession(app ?? {}, session, 'app'))
          return renderNotFoundPage(app, detectedLanguage, requestPath, {
            // A custom not-found page draws data like any page: the same reader.
            // With no app there is no custom page, only the default, which reads nothing.
            db: app === undefined ? db : pageDataReaderFor(db, app, overlaidOnce(db, session)),
            islandBuilder,
            engineVersion,
            ...(session === undefined ? {} : { session }),
          })
        }),
      renderError: (...args) => inEnv(() => renderErrorPage(...args)),
      // The route's masks reader steers the feed's filter as a signed-out
      // reader's records list steers it, on the counts and lookups it names.
      renderRssFeed: (app, baseUrl, readQueryMasks, feedPath) =>
        inEnv(() => {
          const db = withQueryMasks(dbWithin(reachOfNobody(app)), readQueryMasks)
          return renderRssFeed(app, baseUrl, db, feedPath)
        }),
      fetchSitemapRecords: (tableName, options, app) =>
        dbWithin(reachOfNobody(app)).fetchRecords(tableName, options),
    }
  })
)
