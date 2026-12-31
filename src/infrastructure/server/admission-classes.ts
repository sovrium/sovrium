/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * THE table of admission classes: who is served first when the instance is
 * past its capacity (`middleware/request-admission.ts`).
 *
 * Four classes, highest first:
 *
 * | Class | Members |
 * | --- | --- |
 * | `own-action` | the reader's own writes and her own reads: a sort, a filter, a page of rows, an API read |
 * | `page-load` | sign-in, a page load, a page partial |
 * | `background-refresh` | a read the browser sends on its own after someone else's write (it says so, {@link BACKGROUND_READ_HEADER}) |
 * | `export` | an export, an automation's webhook call, a received error report |
 *
 * And one place outside admission, `exempt`: the health probe, the metrics
 * scrape and the engine's own assets (`/assets/*`, the page-search index)
 * answer at once whatever the load; so does a request the server sends itself
 * while serving one already admitted. A file of the public directory is
 * admitted like a page load: its path cannot be told from a page's.
 *
 * How a route gets its class: the FIRST row of {@link ADMISSION_CLASS_TABLE}
 * whose method and path match the request. A new route is classed by adding a
 * row above the row that would otherwise take it, or by falling under an
 * existing prefix row. A request no row matches is classed
 * {@link UNCLASSED_ADMISSION_CLASS}, the LOWEST class: a route nobody classed
 * never silently gets the best one. The `Admission Class Census` drift check
 * (`scripts/drift/check-admission-class-census.ts`) boots the server and fails
 * on an `/api/` route no row matches, on a row that is the first match of no
 * route, and on a prefix row that takes a neighbour's path; its baseline is drain-only.
 *
 * Patterns: a literal path, `:name` for one segment, and a trailing `*` for
 * any rest (including none). A method list absent means every method. The
 * pattern `/*` matches every path OFF the API only: an `/api/` path no row
 * names stays unclassed.
 */

import { isApiPath } from './api-error-envelope'

/** The four classes, highest first, and the place outside admission. */
export const ADMISSION_CLASSES = [
  'own-action',
  'page-load',
  'background-refresh',
  'export',
] as const

/** One of the four classes. */
export type AdmissionClass = (typeof ADMISSION_CLASSES)[number]

/** What a request is: one of the four classes, or outside admission. */
export type AdmissionPlace = AdmissionClass | 'exempt'

/** The class of a request no row of the table matches: the lowest. */
export const UNCLASSED_ADMISSION_CLASS: AdmissionClass = 'export'

/**
 * The header a browser read sent on its own (a refresh after someone else's
 * write, a reconnect) carries, `1`: it ranks that read below a page load. It
 * can only lower a request's class, never raise it.
 */
export const BACKGROUND_READ_HEADER = 'X-Sovrium-Background-Read'

/** One row of the table. */
export interface AdmissionClassRow {
  /** The path pattern (see the module doc). */
  readonly path: string
  /** The methods the row applies to; every method when absent. */
  readonly methods?: readonly string[]
  readonly place: AdmissionPlace
  /**
   * Whether a request the row takes counts as a write, never answered busy to
   * let a read in. Absent, the method decides, and only for a request
   * carrying a credential (`middleware/request-admission.ts`); set, it holds
   * whatever headers the request carries, and the demotion of a request
   * carrying no credential does not apply.
   */
  readonly write?: boolean
  /** Why the row is there, for a reader of the table and of a failing census. */
  readonly why: string
}

const READS = ['GET', 'HEAD'] as const

/** The table, read top to bottom; the first match decides. */
export const ADMISSION_CLASS_TABLE: readonly AdmissionClassRow[] = [
  // Outside admission: what must answer whatever the load.
  { path: '/api/health', place: 'exempt', why: 'the liveness probe answers at once' },
  { path: '/api/metrics', place: 'exempt', why: 'the operator scrape answers at once' },
  { path: '/assets/*', methods: READS, place: 'exempt', why: 'static assets' },
  { path: '/sovrium-search/*', methods: READS, place: 'exempt', why: 'the page-search index' },
  // Exports: the work nobody watches, served last.
  { path: '/api/tables/:table/export*', place: 'export', why: 'a table export' },
  { path: '/api/account/export', place: 'export', why: 'a personal data export' },
  {
    path: '/api/organizations/:organization/export',
    place: 'export',
    why: 'one customer organisation as one ZIP',
  },
  { path: '/api/admin/users/:user/export', place: 'export', why: 'a member data export' },
  { path: '/api/admin/inbound-mail/export', place: 'export', why: 'an inbound mail export' },
  {
    path: '/api/admin/forms/:form/submissions/export',
    place: 'export',
    why: 'a form’s submissions as one CSV download',
  },
  { path: '/api/signatures/requests/:request/export', place: 'export', why: 'a proof export' },
  {
    path: '/api/automations/:automation/webhook',
    place: 'export',
    write: true,
    why: 'an automation call: the only delivery of what it brings, kept as a write',
  },
  {
    path: '/api/tables/:table/calendar-feed/:token.ics',
    methods: READS,
    place: 'export',
    write: false,
    why: 'a calendar feed a calendar app reads on its own schedule',
  },
  // Above the relay's row, which its path would match: a decision a person posts
  // from an approval email is ranked by its credential, as every API request is.
  {
    path: '/api/automations/approvals/email',
    methods: ['POST'],
    place: 'own-action',
    why: 'the decision an approval email’s button posts',
  },
  // The mail relay hands over a message once: the reader's own action, kept as a write.
  {
    path: '/api/automations/:automation/email',
    methods: ['POST'],
    place: 'own-action',
    write: true,
    why: 'a message an inbound mail relay hands over',
  },
  // Sign-in and the live connection: with page loads.
  { path: '/api/auth/*', place: 'page-load', why: 'sign-in and the session' },
  { path: '/api/realtime*', place: 'page-load', why: 'the live connection a page opens' },
  { path: '/api/openapi*', place: 'page-load', why: 'the API reference' },
  { path: '/api/scalar*', place: 'page-load', why: 'the API reference page' },
  // The reader's own action: every other API read and write.
  ...[
    'reads',
    'tables',
    'read-models',
    'forms',
    'buckets',
    'admin',
    'account',
    'organizations',
    'ai',
    'agents',
    'automations',
    'connections',
    'signatures',
    'activity',
    'analytics',
    'search',
    'command-search',
    'view-state',
    'notifications',
    'favorites',
    'recent',
    'shares',
    'users',
    'pages',
    'database-functions',
    'email',
    'scim',
    'session',
    'internal',
  ].map((slug): AdmissionClassRow => ({
    path: `/api/${slug}*`,
    place: 'own-action',
    why: 'the reader’s own read or write',
  })),
  // Below the slug rows, so a slug's own `…/envelope` path keeps its slug's class.
  ...['/api/:project/envelope', '/api/:project/envelope/'].map((path): AdmissionClassRow => ({
    path,
    methods: ['POST'],
    place: 'export',
    write: false,
    why: 'the error-report receiver: a machine ingest nobody watches',
  })),
  // Machine traffic off the API, above the `/*` rows: it asks again after `Retry-After`.
  {
    path: '/v1/logs',
    methods: ['POST'],
    place: 'export',
    write: false,
    why: 'the OTLP logs receiver: a machine ingest nobody watches',
  },
  // Off the API: a page (or its partial) is read, anything else is the reader's own action.
  { path: '/*', methods: READS, place: 'page-load', why: 'a page load or a page partial' },
  { path: '/*', place: 'own-action', why: 'a form post, a function endpoint, an MCP call' },
]

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A pattern compiled once: `:name` one segment (`:name.ics` one segment ending
 * `.ics`), a trailing `*` any rest; `/*` off the API.
 */
const compile = (pattern: string): RegExp => {
  if (pattern === '/*') return /^\/(?!api(?:\/|$)).*$/
  const rest = pattern.endsWith('*')
  const body = (rest ? pattern.slice(0, -1) : pattern)
    .split('/')
    .map((segment) =>
      segment.startsWith(':')
        ? `[^/]+${escapeRegExp(segment.replace(/^:[A-Za-z0-9_]+/, ''))}`
        : escapeRegExp(segment)
    )
    .join('/')
  return new RegExp(`^${body}${rest ? '.*' : ''}$`)
}

const COMPILED = ADMISSION_CLASS_TABLE.map((row) => ({ row, regex: compile(row.path) }))

/**
 * Whether `method` reads a file off the API: a path with an extension other
 * than `.html` (an image of the public directory, `/sitemap.xml`). It is still
 * admitted like a page load, never outside admission: a page route with a
 * parameter (`/blog/:slug`) answers `/blog/a.png` too, and `/sitemap.xml`
 * reads records. Refused, it gets the plain busy answer, not the busy page.
 */
export const readsFileOffApi = (method: string, path: string): boolean =>
  READS.includes(method.toUpperCase() as (typeof READS)[number]) &&
  !path.startsWith('/api/') &&
  /\.(?!html?$)[A-Za-z0-9]{1,8}$/.test(path)

/**
 * Whether `method` and `path` load a page: a read off the API that names no
 * file (an image is not a page). Read by admission (the busy page, the wait a
 * page may spend in line) and by the statement scope (a page load is a read
 * request: its reader leaving stops it).
 */
export const isPageLoad = (method: string, path: string): boolean =>
  !isApiPath(path) &&
  READS.includes(method.toUpperCase() as (typeof READS)[number]) &&
  !readsFileOffApi(method, path)

/** The first row of the table matching `method` and `path`, or `undefined` when none does. */
export const admissionRowOf = (method: string, path: string): AdmissionClassRow | undefined =>
  COMPILED.find(
    ({ row, regex }) =>
      (row.methods === undefined || row.methods.includes(method.toUpperCase())) && regex.test(path)
  )?.row

/**
 * Where a request stands: its row's class, lowered to `background-refresh`
 * when a reader's own read says it was sent on its own; a request no row
 * matches is {@link UNCLASSED_ADMISSION_CLASS}.
 */
export const admissionPlaceOf = (
  method: string,
  path: string,
  backgroundRead: boolean
): AdmissionPlace => placeOfRow(admissionRowOf(method, path), backgroundRead)

/** {@link admissionPlaceOf} for a row already found (`undefined`: none matched). */
export const placeOfRow = (
  row: AdmissionClassRow | undefined,
  backgroundRead: boolean
): AdmissionPlace => {
  const place = row?.place ?? UNCLASSED_ADMISSION_CLASS
  return backgroundRead && (place === 'own-action' || place === 'page-load')
    ? 'background-refresh'
    : place
}
