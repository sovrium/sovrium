/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { EmbeddedAppMount } from '@/application/ports/contracts/embedded-app-mount'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { BoundRecordOperator } from '@/application/ports/services/bound-record-operator'
import type {
  PlannedReadMade,
  ReadEndpointAnswer,
  ReadEndpointPage,
} from '@/application/ports/services/page-endpoint-reads'
import type { PageRegions } from '@/application/ports/services/page-regions'
import type {
  FetchSitemapRecords,
  PageRenderResult,
  RenderRssFeed,
} from '@/application/ports/services/page-renderer'
import type { PageSections } from '@/application/ports/services/page-sections'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { ViewerIdentity } from '@/domain/models/app/pages/component-session-visibility-service'
import type { CallerCapability } from '@/domain/models/app/pages/components/visibility'
import type { CallerFieldReader } from '@/domain/models/app/tables/field-read-filter-service'

/** One session cookie as the auth layer sets it: its name and the attributes it is set with. */
export interface SessionCookie {
  readonly name: string
  readonly attributes: {
    readonly path?: string
    readonly domain?: string
    readonly secure?: boolean
    readonly httpOnly?: boolean
    readonly sameSite?: 'strict' | 'lax' | 'none' | 'Strict' | 'Lax' | 'None'
    readonly partitioned?: boolean
  }
}

/**
 * Hono app configuration for route setup
 */
export interface HonoAppConfig {
  readonly app: App
  readonly publicDir?: string
  /**
   * The `public/` folders of the folders the config lists under
   * `sharedFolders`, in list order, each served after `publicDir`.
   */
  readonly sharedPublicDirs?: readonly string[]
  /**
   * Where the embedded operator console is mounted — one placement, or none.
   *
   * INJECTED by `compose-hono-app.ts` rather than imported by the routes that
   * read it, and the reason is a layer boundary. Resolving a mount decodes the
   * embedded preset (`infrastructure/assets/admin-preset.ts`), which is
   * infrastructure; the two routes that consume the answer — the mount's own
   * registration and the URL canonicalizer, which must not rewrite paths inside
   * a mount — are presentation. The composition root is the one place already
   * permitted to hold both, so it resolves once at boot and threads the value,
   * exactly as it already does for `getSession` in the same expression.
   *
   * Resolving ONCE also removes a per-request allocation: the canonicalizer
   * rebuilt its reserved-prefix list on every request through two `use('*')`
   * handlers, for a value that is fixed for the lifetime of the process.
   *
   * Optional, and absent means "no console", which is what the resolver itself
   * returns when `SOVRIUM_ADMIN=off` or the app declares no `admin` key. A
   * caller that wires nothing therefore gets a server with no console — the
   * same visible outcome as switching it off, not a crash and not a
   * half-mounted surface.
   */
  readonly adminMounts?: readonly EmbeddedAppMount[]
  /**
   * Whether this server serves draft languages (`PAGES_PREVIEW_DRAFT_LANGUAGES`),
   * as the environment was decoded once when the server started. INJECTED by
   * the composition root like `adminMounts`: no route reads the environment
   * again, inside a request's context or outside it. Absent means no.
   */
  readonly draftLanguagesServed?: boolean
  readonly renderPage: (
    app: App,
    path: string,
    requestContext?: {
      readonly detectedLanguage?: string
      readonly session?: SessionInfo
      /** Whose records the page's reads reach; absent, those its `session` reaches in the app. */
      readonly reach?: OrganizationReach | undefined
      readonly cookies?: Readonly<Record<string, string>>
      readonly previewMode?: boolean
      readonly requestQuery?: Readonly<Record<string, string>>
      readonly urlLanguage?: string
      /** G1: scheme + host this request arrived on, feeding `$app.origin`. */
      readonly requestOrigin?: string
      /** G1: the app whose facts `$app.*` prints — the OPERATOR's, under a mount. */
      readonly hostApp?: App
      /** G2: mount base every derived breadcrumb href hangs off. */
      readonly basePath?: string
      /**
       * G3: the server-side rows reader `page.redirectToFirst` resolves its
       * first row through. Its ABSENCE is indistinguishable from an empty
       * collection — the resolver renders the page — so a funnel that has a
       * request and omits it fails silently.
       */
      readonly fetchSystemRows?: (
        endpoint: string,
        rowsKey: string
      ) => Promise<readonly Record<string, unknown>[]>
      /** The same read with the total the route reports: see the port (`page-renderer.ts`). */
      readonly fetchSystemPage?: ReadEndpointPage
      /** A read's whole answer: see the port (`page-renderer.ts`). */
      readonly fetchSystemAnswer?: ReadEndpointAnswer
      /** Which planned reads this render may draw from: see the port (`page-endpoint-reads.ts`). */
      readonly plannedReadMade?: PlannedReadMade
      readonly sections?: PageSections // a page that may be sent in parts (`page-sections.ts`)
      readonly regions?: PageRegions // some of its regions alone (`page-regions.ts`)
      /**
       * The SINGLE-RECORD sibling, for a page-level `{ system }`
       * binding. Unlike the rows reader above, its absence is MEANINGFUL rather
       * than silent: the page falls back to the client-side enhancer marker,
       * because a render with no request has no caller whose 404 it could be.
       */
      readonly fetchSystemRecord?: (
        endpoint: string,
        recordKey: string | undefined
      ) => Promise<Readonly<Record<string, unknown>> | undefined>
      /**
       * P10/mount: the caller's resolved POWERS. A mounted app renders
       * session-less by design, so the capability gates are inert without it.
       * See the port (`page-renderer.ts`) for why the powers travel and the
       * session does not.
       */
      readonly callerCapabilities?: readonly CallerCapability[]
      /** The mounted console caller's role and groups, for her record sheet's field access only: see the port (`page-renderer.ts`). */
      readonly callerFieldReader?: CallerFieldReader | undefined
      /** Who that caller is, for the conditions and the `when` answered without a session: see the port. */
      readonly viewerIdentity?: ViewerIdentity | undefined
      /** A design-system specimen, drawn on sample readers: see the port (`page-renderer.ts`). */
      readonly specimen?: boolean
      /** A mounted page's bound record, read for its operator: see the port (`bound-record-operator.ts`). */
      readonly boundRecordOperator?: BoundRecordOperator
      /** The table passwords the visitor typed on a page: see the port (`page-renderer.ts`). */
      readonly unlockedReadPasswords?: ReadonlySet<string>
    }
  ) => PageRenderResult | Promise<PageRenderResult>
  readonly renderNotFoundPage: (
    app?: App,
    detectedLanguage?: string,
    requestPath?: string,
    /** The reader, so a block gated on sign-in or a role shows as on `/404` itself. */
    session?: SessionInfo
  ) => string | Promise<string>
  readonly renderErrorPage: (
    app?: App,
    detectedLanguage?: string,
    requestId?: string
  ) => string | Promise<string>
  /**
   * RSS feed renderer (the pages access publishing requirement — a pages publishing spec).
   *
   * Returns the RSS 2.0 XML body for the first PUBLIC page that declares
   * `rss !== false` (`findRssPage`), or `undefined` when no such page exists
   * (the route handler responds 404). Optional so a caller that wires no
   * renderer gets a 404 by default rather than a runtime crash.
   */
  readonly renderRssFeed?: RenderRssFeed
  /**
   * Row reader behind the sitemap's record fan-out. Optional: without it a
   * collection page contributes no record entries.
   */
  readonly fetchSitemapRecords?: FetchSitemapRecords
  readonly getSession?: (headers: Headers) => Promise<SessionInfo | undefined>
  /**
   * The session cookies to expire for a request whose session `getSession`
   * refused (presented from another browser) or found ended, as signing out
   * expires them; `undefined` for a request that carried no session cookie or
   * a session that was honoured. Read after `getSession` ran on the same
   * `headers`.
   */
  readonly endedSession?: (headers: Headers) => readonly SessionCookie[] | undefined
  /**
   * The session `getSession` resolved for the request carrying `headers`, or
   * `undefined` when it resolved none. Read after `getSession` ran on the same
   * `headers`: every read the page makes as its reader adopts it, so the
   * reader is resolved once per page, from the page's own request.
   */
  readonly resolvedSession?: (headers: Headers) => UserSession | undefined
  /**
   * Record one read a page's render made of the app's own API in the request's
   * page timings (`Server-Timing`): its interval, and the endpoint as
   * configured (placeholders unfilled), when the reader knows it.
   */
  readonly recordEndpointRead?: (
    interval: { readonly start: number; readonly end: number },
    configuredEndpoint: string | undefined
  ) => void
}
