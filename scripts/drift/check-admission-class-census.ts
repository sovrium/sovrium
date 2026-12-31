#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Admission Class Census — every route the server registers falls in a
 * deliberate admission class, and every row of the class table still classes
 * a route.
 *
 * ## Why this check exists
 *
 * Past its capacity the instance serves requests by class
 * (`src/infrastructure/server/admission-classes.ts`, ADR-073). An `/api/…`
 * path no row names falls to `UNCLASSED_ADMISSION_CLASS`, the lowest, so a new
 * route nobody classed is refused first under load and no test notices: every
 * spec runs below capacity. And the table's own-action rows are a hand-kept
 * list of API prefixes: a prefix nobody serves, or one that swallows its
 * neighbour (`/api/database*` takes `/api/database-functions/…`), reads as a
 * decision while deciding nothing.
 *
 * ## The contract
 *
 * 1. UNCLASSED: every declared `/api/…` route (an `ALL` route judged as `GET`
 *    and `POST`) is matched by a row. The whole-API wildcard (`/api/*`, the
 *    unmatched-path answer and the API-wide middleware) is not a route of its
 *    own: it serves any API path, classed by the path it serves.
 * 2. DEAD ROW: every row is the FIRST match of at least one declared route, or
 *    of a {@link CATCH_ALL_REQUESTS} sample. A row shadowed by an earlier one is
 *    as dead as a row naming nothing.
 * 3. BLEED: a literal prefix row (`/api/tables*`) matches only its own path or
 *    a path continuing with `/` or `.`; `/api/database*` taking
 *    `/api/database-functions/…` is a finding.
 * 4. CATCH-ALL REQUEST: a request served by a wildcard route (the page-search
 *    index, a file of the public-directory catch-all) is first-matched by the
 *    row it names, and the file serving it still names the prefix.
 * 5. UNMOUNTED LITERAL: every `.get|.post|.put|.patch|.delete|.all('/api/…')`
 *    literal under `src/` is a route of one of the probes, so a route mounted
 *    only under a config surface neither probe declares cannot pass unseen.
 * 6. SCREENED: a request a real admission screen matches (the MCP endpoint at
 *    any mount, a webhook, a relay) is ranked before the table, so never
 *    UNCLASSED; the rows wholly screened are exactly {@link SCREENED_ROWS}
 *    (else SCREEN LOST or SCREENED UNDECLARED).
 *
 * HOW THE ROUTES ARE ENUMERATED: by booting the real composition
 * (`createHonoApp`) in a child process, three times — a bare app (no `auth`: the
 * no-auth branches) and a full one (auth, SCIM, analytics, MCP over HTTP,
 * forms, buckets, webhooks, a function endpoint, a telemetry receiver, an
 * embedded agent, a password page), and a third with the MCP endpoint and a
 * declared page under `/api/` — and reading Hono's route table, as
 * `Share Door Census` does. Route registration reads no dialect, so one
 * dialect (SQLite in memory) serves every boot.
 *
 * ENFORCING against a DRAIN-ONLY baseline,
 * `scripts/baselines/admission-class-census.json`: the findings that stand,
 * each with its reason. A new finding fails; an entry whose finding is gone
 * fails until `--update-baseline` drops it (it never adds). Skip flag:
 * `--skip-admission-class-census`.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { Data, Effect, Schema } from 'effect'
import { Context } from 'hono'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  ADMISSION_CLASS_TABLE,
  admissionRowOf,
  type AdmissionClassRow,
} from '@/infrastructure/server/admission-classes'
import { readBaseline, writeBaseline } from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import type { DriftOutcome } from '../lib/drift-types'
import type { App } from '@/domain/models/app'
import type { Hono } from 'hono'

const TAG = 'Admission Class Census'
const CHECK = 'check-admission-class-census'
const ROOT = resolve(import.meta.dir, '../..')
const SELF = resolve(import.meta.dir, 'check-admission-class-census.ts')
const TABLE_FILE = 'src/infrastructure/server/admission-classes.ts'
export const BASELINE = 'scripts/baselines/admission-class-census.json'
const UPDATE = `bun run scripts/drift/${CHECK}.ts --update-baseline`
const EMIT_FLAG = '--emit-routes'
export const PROBE_SENTINEL = 'ADMISSION_CLASS_CENSUS_PROBE '
export const SCREENED_SENTINEL = 'ADMISSION_CLASS_CENSUS_SCREENED '
const PROBE_TIMEOUT_MS = 90_000
/** Floors on distinct `METHOD path` pairs, under what each boot mounts. */
const MIN_BARE_ROUTES = 350
const MIN_FULL_ROUTES = 500
/** Floor on `/api/…` route literals under `src/`. */
const MIN_SOURCE_LITERALS = 150
/**
 * The third boot puts under `/api/` what an operator or an app may put there:
 * the MCP endpoint (`MCP_MOUNT_PATH` accepts any `/[a-z0-9-/]*` path) and a
 * declared page (served by the page catch-all, never a route of its own). The
 * paths are ones no row names on purpose: the table is literal, so a mount or
 * a page at an arbitrary `/api/…` path is what it cannot class.
 */
const API_MCP_MOUNT = '/api/census-mcp'
const API_PAGE_PATH = '/api/census-page'

/** One declared route of Hono's table. */
export interface Route {
  readonly method: string
  readonly path: string
}

/** A request a wildcard route serves, the row that must class it, and the file serving it. */
export interface CatchAllRequest {
  readonly method: string
  readonly path: string
  readonly row: string
  readonly servedBy: string
  readonly why: string
}

/**
 * Requests no declared route PATH names, because a wildcard route serves them;
 * the row classing them is live through these samples alone.
 */
export const CATCH_ALL_REQUESTS: readonly CatchAllRequest[] = [
  {
    method: 'GET',
    path: '/sovrium-search/index.json',
    row: '/sovrium-search/*',
    servedBy: 'src/infrastructure/server/route-setup/static-assets.ts',
    why: 'the page-search index is a file of a public-directory catch-all (`GET /*`), mounted only when a page holds a page-scoped search and its index exists',
  },
]

/** Rows standing SCREENED: the row states the declared case; anything else ranks as no credential. */
export const SCREENED_ROWS: Readonly<Record<string, string>> = {
  '/api/automations/:automation/webhook':
    'a webhook the app declares keeps a write’s place (export); screen: src/presentation/api/automations/admission-screen.ts',
  '/api/automations/:automation/email [POST]':
    'a relay hand-over the app declares, with its token, keeps a write’s place (own-action); same screen',
}

/** Screened `METHOD path` pairs each probe must report: the screens still run in the probe. */
export const REQUIRED_SCREENED: Readonly<Record<ProbeProfile, readonly string[]>> = {
  bare: [],
  full: ['POST /api/automations/:name/webhook'],
  mounted: [`POST ${API_MCP_MOUNT}`],
}

/**
 * Routes each probe must declare: one per config surface that gates a mount.
 * Missing, the probe stopped declaring that surface and the walk is short.
 */
export const REQUIRED_ROUTES: Readonly<Record<ProbeProfile, readonly string[]>> = {
  bare: ['GET /api/health', 'POST /forms/*'],
  full: [
    'GET /api/health',
    'POST /mcp',
    'POST /api/:project/envelope',
    'POST /api/pages/unlock',
    'POST /api/analytics/collect',
    'GET /api/scim/v2/Users',
    'GET /api/organizations',
    'POST /api/automations/:name/webhook',
    'POST /v1/logs',
  ],
  mounted: [`POST ${API_MCP_MOUNT}`, `GET ${API_PAGE_PATH}`],
}

type ProbeProfile = 'bare' | 'full' | 'mounted'
const PROFILES: readonly ProbeProfile[] = ['bare', 'full', 'mounted']
type RowOf = (method: string, path: string) => AdmissionClassRow | undefined

export interface CensusInput {
  readonly routes: readonly Route[]
  readonly rows: readonly AdmissionClassRow[]
  readonly rowOf: RowOf
  readonly catchAll: readonly CatchAllRequest[]
  /** `METHOD path` literals under `src/`, with their file. */
  readonly literals: readonly { readonly route: string; readonly file: string }[]
  /** The text of a `servedBy` file, or `undefined` when it does not exist. */
  readonly readSource: (file: string) => string | undefined
  /** `METHOD path` pairs (an `ALL` route as its judged methods) an admission screen matches. */
  readonly screened?: ReadonlySet<string>
  /** The row keys whose standing is SCREENED ({@link SCREENED_ROWS}). */
  readonly screenedRows?: readonly string[]
}

/** The concrete path a route pattern answers: one segment per parameter, one for a wildcard. */
export const sampleOf = (path: string): string => {
  const sample = path
    .replace(/:[A-Za-z0-9_]+(\{[^}]*\})?\??/g, 'census-param')
    .replace(/\*/g, 'census-rest')
  return sample.startsWith('/') ? sample : `/${sample}`
}

const WHOLE_API = '/api/census-rest'
const methodsOf = (method: string): readonly string[] =>
  method === 'ALL' ? ['GET', 'POST'] : [method]

/** A literal prefix row matching a path that continues past it with neither `/` nor `.`. */
const bleeds = (row: AdmissionClassRow, sample: string): boolean => {
  if (!row.path.endsWith('*') || row.path.includes(':') || row.path.endsWith('/*')) return false
  const prefix = row.path.slice(0, -1)
  const next = sample.charAt(prefix.length)
  return sample.startsWith(prefix) && next !== '' && next !== '/' && next !== '.'
}

/** The findings, each a stable key (the baseline's unit) ; empty when the table is whole. */
export const evaluateAdmissionCensus = (input: CensusInput): readonly string[] => {
  const probes = input.routes.flatMap((route) =>
    methodsOf(route.method).map((method) => ({ method, route, sample: sampleOf(route.path) }))
  )
  const judged = probes.filter((probe) => probe.sample !== WHOLE_API)
  const matched = judged.map((probe) => ({
    ...probe,
    row: input.rowOf(probe.method, probe.sample),
    screened: input.screened?.has(`${probe.method} ${probe.route.path}`) === true,
  }))
  const wholly = screenedRowKeys(matched)
  const declared = new Set(input.screenedRows ?? [])
  const catchAll = input.catchAll.map((request) => ({
    request,
    row: input.rowOf(request.method, request.path),
  }))
  const live = new Set<AdmissionClassRow>([
    ...matched.flatMap((probe) => (probe.row === undefined ? [] : [probe.row])),
    ...catchAll.flatMap((entry) => (entry.row === undefined ? [] : [entry.row])),
  ])
  const mounted = new Set(input.routes.map((route) => `${route.method} ${route.path}`))
  return [
    ...new Set([
      ...matched
        .filter(
          (probe) => probe.row === undefined && !probe.screened && probe.sample.startsWith('/api/')
        )
        .map((probe) => `UNCLASSED ${probe.route.method} ${probe.route.path}`),
      ...input.rows.filter((row) => !live.has(row)).map((row) => `DEAD ROW ${rowKey(row)}`),
      ...matched
        .filter((probe) => probe.row !== undefined && bleeds(probe.row, probe.sample))
        .map(
          (probe) => `BLEED ${rowKey(probe.row as AdmissionClassRow)} takes ${probe.route.path}`
        ),
      ...catchAll
        .filter((entry) => entry.row?.path !== entry.request.row)
        .map(
          (entry) =>
            `CATCH-ALL REQUEST ${entry.request.method} ${entry.request.path} is not classed by ${entry.request.row}`
        ),
      ...catchAll
        .filter((entry) => {
          const prefix = entry.request.row.replace(/[/*]/g, '')
          return !(input.readSource(entry.request.servedBy) ?? '').includes(prefix)
        })
        .map(
          (entry) =>
            `CATCH-ALL REQUEST ${entry.request.path}: ${entry.request.servedBy} no longer serves it`
        ),
      ...input.literals
        .filter((literal) => !mounted.has(literal.route))
        .map((literal) => `UNMOUNTED LITERAL ${literal.route} (${literal.file})`),
      ...[...declared].filter((key) => !wholly.has(key)).map((key) => `SCREEN LOST ${key}`),
      ...[...wholly].filter((key) => !declared.has(key)).map((key) => `SCREENED UNDECLARED ${key}`),
    ]),
  ].toSorted((a, b) => a.localeCompare(b))
}

const rowKey = (row: AdmissionClassRow): string =>
  row.methods === undefined ? row.path : `${row.path} [${row.methods.join(',')}]`

/** The keys of the rows every route of which a screen ranks before the table. */
const screenedRowKeys = (
  matched: readonly { readonly row: AdmissionClassRow | undefined; readonly screened: boolean }[]
): ReadonlySet<string> => {
  const taken = matched.flatMap((probe) => (probe.row === undefined ? [] : [probe]))
  const rows = new Set(taken.map((probe) => probe.row as AdmissionClassRow))
  return new Set(
    [...rows]
      .filter((row) => taken.filter((probe) => probe.row === row).every((probe) => probe.screened))
      .map(rowKey)
  )
}

/** The judged methods and path of every route, as the screened set keys them. */
const judgedPairs = (routes: readonly Route[]): readonly { method: string; route: Route }[] =>
  routes.flatMap((route) => methodsOf(route.method).map((method) => ({ method, route })))

const LITERAL = /\.(get|post|put|patch|delete|all)\(\s*(['"`])(\/api\/[^'"`$]*)\2/g

/** The `/api/…` route literals of one source text, as `METHOD path`; comment lines skipped. */
export const scanApiRouteLiterals = (source: string): readonly string[] =>
  source
    .split('\n')
    .filter((line) => !/^\s*(\*|\/\/)/.test(line))
    .flatMap((line) =>
      [...line.matchAll(LITERAL)].map(
        (match) => `${(match[1] ?? '').toUpperCase()} ${match[3] ?? ''}`
      )
    )

const walkSources = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return walkSources(full)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : []
  })

const collectLiterals = (): CensusInput['literals'] =>
  walkSources(join(ROOT, 'src')).flatMap((file) =>
    scanApiRouteLiterals(readFileSync(file, 'utf8')).map((route) => ({
      route,
      file: relative(ROOT, file).split('\\').join('/'),
    }))
  )

// ---------------------------------------------------------------------------
// The probe: a child process boots the real composition and prints its routes.
// ---------------------------------------------------------------------------

const NOOP = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return {} }' },
} as const

/** One entity of each kind whose presence mounts a route family. */
const FULL_APP = {
  name: 'admission-census',
  env: [
    { key: 'SCIM_TOKEN', required: true },
    { key: 'HOOK_TOKEN', required: true },
    { key: 'PRESS_PASSWORD', required: true },
  ],
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    scim: { token: '$env.SCIM_TOKEN' },
    organizations: {},
  },
  analytics: true,
  tables: [
    { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    { id: 2, name: 'apps', fields: [{ id: 1, name: 'ingest_key', type: 'single-line-text' }] },
  ],
  buckets: [{ name: 'files' }],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      path: '/contact-us',
      access: { require: 'all' },
      submitTo: { table: 'tasks' },
      fields: [{ kind: 'table-field', column: 'title' }],
    },
  ],
  automations: [
    { name: 'hook', trigger: { type: 'webhook', method: 'POST' }, actions: [NOOP] },
    {
      name: 'quote',
      trigger: { type: 'webhook', method: 'POST', path: 'quote', auth: { type: 'public' } },
      actions: [NOOP],
    },
    {
      name: 'errors',
      trigger: {
        type: 'webhook',
        method: 'POST',
        protocol: 'sentry',
        auth: { type: 'projectKey', table: 'apps', keyField: 'ingest_key' },
      },
      actions: [NOOP],
    },
    {
      name: 'logs',
      trigger: {
        type: 'webhook',
        method: 'POST',
        protocol: 'otlp-logs',
        auth: { type: 'projectKey', table: 'apps', keyField: 'ingest_key' },
      },
      actions: [NOOP],
    },
    { name: 'by-hand', trigger: { type: 'manual' }, actions: [NOOP] },
  ],
  agents: [{ name: 'concierge', role: 'member', systemPrompt: 'Help.', embed: { enabled: true } }],
  pages: [
    { name: 'home', path: '/', components: [{ type: 'text', content: 'Home' }] },
    {
      name: 'press',
      path: '/press',
      access: { require: 'all', password: '$env.PRESS_PASSWORD' },
      components: [{ type: 'text', content: 'Press' }],
    },
  ],
} as const

/** What the third boot declares under `/api/`: a page, beside the MCP mount its env moves there. */
const MOUNTED_APP = {
  name: 'admission-census',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [{ name: 'api-page', path: API_PAGE_PATH, components: [{ type: 'text', content: 'A' }] }],
} as const

const APP_OF: Readonly<Record<ProbeProfile, unknown>> = {
  bare: { name: 'admission-census' },
  full: FULL_APP,
  mounted: MOUNTED_APP,
}

/** The environment each profile boots with: the full one turns on the env-gated mounts. */
const PROFILE_ENV: Readonly<Record<ProbeProfile, Readonly<Record<string, string>>>> = {
  bare: {},
  mounted: {
    MCP_ENABLED: 'true',
    MCP_TRANSPORT: 'streamable-http',
    MCP_MOUNT_PATH: API_MCP_MOUNT,
  },
  full: {
    MCP_ENABLED: 'true',
    MCP_TRANSPORT: 'streamable-http',
    SCIM_TOKEN: 'census',
    HOOK_TOKEN: 'census',
    PRESS_PASSWORD: 'census',
    SOVRIUM_AGENT_EMBED_ORIGINS: 'https://partner.example',
    AI_PROVIDER: 'ollama',
    GEOCODER_URL: 'https://geocoder.example/search',
  },
}

/** Child mode: boot one profile's app and print its distinct routes. */
const emitRoutes = async (profile: ProbeProfile): Promise<void> => {
  const { AppSchema } = await import('@/domain/models/app')
  const { createDomainRuntime } = await import('@/infrastructure/server/domain-runtime')
  const { createHonoApp } = await import('@/infrastructure/server/compose-hono-app')
  const app = Schema.decodeUnknownSync(AppSchema)(APP_OF[profile])
  const context = await createDomainRuntime(app).context()
  const hono = await createHonoApp({
    app,
    domainContext: context,
    renderPage: () => '',
    renderNotFoundPage: () => '',
    renderErrorPage: () => '',
  })
  // A page under `/api/` is served by the `GET *` catch-all, so it is no route
  // of Hono's table: it is judged as the `GET` it answers.
  const apiPages = (app.pages ?? [])
    .flatMap((page) => (typeof page.path === 'string' ? [page.path] : []))
    .filter((path) => path.startsWith('/api/'))
    .map((path) => `GET ${path}`)
  const routes = [
    ...new Set([...hono.routes.map((route) => `${route.method} ${route.path}`), ...apiPages]),
  ]
  const screened = await screenedPairs(app, hono, routes)
  await Bun.write(
    Bun.stdout,
    `${PROBE_SENTINEL}${JSON.stringify(routes)}\n${SCREENED_SENTINEL}${JSON.stringify(screened)}\n`
  )
  process.exit(0)
}

/** The `METHOD path` pairs the real admission screens match, asked with each route's sample. */
const screenedPairs = async (
  app: App,
  hono: Readonly<Hono>,
  routes: readonly string[]
): Promise<readonly string[]> => {
  const { automationAdmissionScreenFor } =
    await import('@/presentation/api/automations/admission-screen')
  const { mcpAdmissionScreenFor } = await import('@/presentation/api/mcp/admission-screen')
  const screens = [
    automationAdmissionScreenFor(app),
    mcpAdmissionScreenFor(hono, process.env, undefined),
  ].filter((screen) => screen !== undefined)
  const pairs = judgedPairs(
    routes.map((route) => {
      const space = route.indexOf(' ')
      return { method: route.slice(0, space), path: route.slice(space + 1) }
    })
  )
  return pairs
    .filter(({ method, route }) => {
      const path = sampleOf(route.path)
      const raw = new Request(`http://census.invalid${path}`, { method })
      const request = new Context(raw, { path, env: {} })
      return screens.some((screen) => screen.matches(request))
    })
    .map(({ method, route }) => `${method} ${route.path}`)
}

class AdmissionProbeError extends Data.TaggedError('AdmissionProbeError')<{
  readonly message: string
}> {}

/** Read the child's payload off its stdout. Throws when there is none. */
export const parseProbeOutput = (stdout: string): readonly Route[] => {
  const line = stdout.split('\n').find((candidate) => candidate.startsWith(PROBE_SENTINEL))
  if (line === undefined) throw new Error(`${CHECK}: the route probe printed no payload line`)
  const parsed: unknown = JSON.parse(line.slice(PROBE_SENTINEL.length))
  if (!Array.isArray(parsed) || !parsed.every((route) => typeof route === 'string')) {
    throw new TypeError(`${CHECK}: the route probe payload is not a list of routes`)
  }
  return parsed.map((route) => {
    const space = route.indexOf(' ')
    return { method: route.slice(0, space), path: route.slice(space + 1) }
  })
}

/** Read the child's screened `METHOD path` pairs off its stdout. Throws when there are none. */
export const parseScreenedOutput = (stdout: string): readonly string[] => {
  const line = stdout.split('\n').find((candidate) => candidate.startsWith(SCREENED_SENTINEL))
  if (line === undefined) throw new Error(`${CHECK}: the route probe printed no screened line`)
  const parsed: unknown = JSON.parse(line.slice(SCREENED_SENTINEL.length))
  if (!Array.isArray(parsed) || !parsed.every((pair) => typeof pair === 'string')) {
    throw new TypeError(`${CHECK}: the screened payload is not a list of routes`)
  }
  return parsed
}

type ProbeResult = { readonly routes: readonly Route[]; readonly screened: readonly string[] }
const probe = (profile: ProbeProfile): Effect.Effect<ProbeResult, AdmissionProbeError> =>
  Effect.scoped(
    Effect.gen(function* () {
      const cwd = yield* Effect.acquireRelease(
        Effect.sync(() => mkdtempSync(join(tmpdir(), 'sovrium-admission-census-'))),
        (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true }))
      )
      const result = yield* spawn([process.execPath, SELF, EMIT_FLAG, profile], {
        cwd,
        timeout: PROBE_TIMEOUT_MS,
        throwOnError: false,
        env: {
          PATH: process.env['PATH'] ?? '',
          HOME: process.env['HOME'] ?? cwd,
          TMPDIR: tmpdir(),
          DATABASE_URL: ':memory:',
          ...PROFILE_ENV[profile],
        },
      }).pipe(
        Effect.provide(CommandServiceLive),
        Effect.mapError(
          (error) =>
            new AdmissionProbeError({
              message: `${CHECK}: the ${profile} route probe could not run (${error._tag}).`,
            })
        )
      )
      if (result.exitCode !== 0) {
        return yield* new AdmissionProbeError({
          message: `${CHECK}: the ${profile} route probe exited ${result.exitCode}.\n${result.stderr.slice(-2000)}`,
        })
      }
      return yield* Effect.try({
        try: () => ({
          routes: parseProbeOutput(result.stdout),
          screened: parseScreenedOutput(result.stdout),
        }),
        catch: (cause) =>
          new AdmissionProbeError({
            message: cause instanceof Error ? cause.message : String(cause),
          }),
      })
    })
  )

// ---------------------------------------------------------------------------
// Baseline, canaries, the run.
// ---------------------------------------------------------------------------

const BaselineSchema = Schema.Struct({
  findings: Schema.Array(Schema.Struct({ finding: Schema.String, reason: Schema.String })),
})
type Baseline = typeof BaselineSchema.Type

const TABLES_ROW = ADMISSION_CLASS_TABLE.find((row) => row.path === '/api/tables*')
const CANARY_DEAD: AdmissionClassRow = {
  path: '/api/census-canary*',
  place: 'own-action',
  why: 'canary',
}

/** Canaries over the LIVE routes: each injects one defect the census must see. */
const canariesOver = (base: CensusInput): readonly Canary<CensusInput>[] => [
  {
    name: 'an API route with no row',
    input: { ...base, routes: [...base.routes, { method: 'GET', path: '/api/census-canary' }] },
    expect: 'flag',
    why: 'An unclassed API route is no longer seen: the census would pass a route the busy answer refuses first.',
  },
  {
    name: 'the /api/tables* row removed',
    // No later row can take an `/api/tables/…` path (`/*` is off the API), so
    // answering `undefined` where the real table answers that row IS its removal.
    input: {
      ...base,
      rowOf: (method, path) => {
        const row = base.rowOf(method, path)
        return row === TABLES_ROW ? undefined : row
      },
    },
    expect: 'flag',
    why: 'Removing a live row no longer turns its routes unclassed: the walk did not reach the table routes.',
  },
  {
    name: 'a row naming no route',
    input: { ...base, rows: [...base.rows, CANARY_DEAD] },
    expect: 'flag',
    why: 'A dead row is no longer seen: the hand-kept prefix list could rot unnoticed.',
  },
  {
    name: 'a prefix row swallowing its neighbour',
    input: {
      ...base,
      rowOf: (method, path) =>
        path.startsWith('/api/tables/')
          ? { ...CANARY_DEAD, path: '/api/tab*' }
          : base.rowOf(method, path),
    },
    expect: 'flag',
    why: 'A bleeding prefix is no longer seen.',
  },
  {
    name: 'the screens no longer taking the webhook',
    input: { ...base, screened: new Set<string>() },
    expect: 'flag',
    why: 'A screened row the screens stopped taking is no longer seen: its standing would silently fall back to the table.',
  },
  {
    name: 'a screened API route with no row',
    input: {
      ...base,
      routes: [{ method: 'POST', path: '/api/census-canary' }],
      rows: [],
      catchAll: [],
      literals: [],
      screened: new Set(['POST /api/census-canary']),
      screenedRows: [],
    },
    expect: 'silent',
    why: 'A route a screen ranks is reported unclassed: the census reads the table alone and would demand a row the server never consults.',
  },
  {
    name: 'a classed route and its row',
    input: {
      ...base,
      routes: [{ method: 'GET', path: '/api/tables/:tableId/records' }],
      rows: TABLES_ROW === undefined ? [] : [TABLES_ROW],
      catchAll: [],
      literals: [],
      screened: new Set<string>(),
      screenedRows: [],
    },
    expect: 'silent',
    why: 'A clean pair reports a finding: the census flags everything and proves nothing.',
  },
]

const KEY_OF_CANARY: Readonly<Record<string, string>> = {
  'an API route with no row': 'UNCLASSED GET /api/census-canary',
  'the /api/tables* row removed': 'UNCLASSED GET /api/tables',
  'a row naming no route': 'DEAD ROW /api/census-canary*',
  'a prefix row swallowing its neighbour': 'BLEED /api/tab*',
  'the screens no longer taking the webhook': 'SCREEN LOST /api/automations/:automation/webhook',
}

const readSource = (file: string): string | undefined => {
  const full = join(ROOT, file)
  return existsSync(full) ? readFileSync(full, 'utf8') : undefined
}

/** Consumed by the `check-drift.ts` orchestrator. */
export const runAdmissionClassCensus = async (
  options: { readonly updateBaseline?: boolean } = {}
): Promise<DriftOutcome> => {
  const [b, f, m] = await Effect.runPromise(
    Effect.all([probe('bare'), probe('full'), probe('mounted')], { concurrency: 3 })
  )
  const routesOf: Readonly<Record<ProbeProfile, readonly Route[]>> = {
    bare: b.routes,
    full: f.routes,
    mounted: m.routes,
  }
  const { bare, full, mounted } = routesOf
  const screenedOf = { bare: b.screened, full: f.screened, mounted: m.screened }
  const literals = collectLiterals()
  assertFloors([
    {
      check: CHECK,
      name: 'bare-app route(s)',
      actual: bare.length,
      min: MIN_BARE_ROUTES,
      why: 'The bare probe booted a fraction of the server: fix emitRoutes.',
    },
    {
      check: CHECK,
      name: 'full-app route(s)',
      actual: full.length,
      min: MIN_FULL_ROUTES,
      why: 'The full probe booted a fraction of the server: fix emitRoutes or FULL_APP.',
    },
    {
      check: CHECK,
      name: '/api route literal(s) under src/',
      actual: literals.length,
      min: MIN_SOURCE_LITERALS,
      why: 'The literal scan stopped matching, so an unmounted route could not be seen.',
    },
  ])
  const missing = PROFILES.flatMap((profile) => {
    const declared = new Set(routesOf[profile].map((r) => `${r.method} ${r.path}`))
    const screened = new Set(screenedOf[profile])
    return [
      ...REQUIRED_ROUTES[profile]
        .filter((route) => !declared.has(route))
        .map((route) => `${profile}: ${route}`),
      ...REQUIRED_SCREENED[profile]
        .filter((pair) => !screened.has(pair))
        .map((pair) => `${profile}: ${pair} as screened`),
    ]
  })
  if (missing.length > 0) {
    throw new Error(
      `${CHECK}: the probe no longer declares ${missing.join(', ')}; the config surface that mounts it fell out of the probe app, so the walk is short.`
    )
  }
  const routes = [
    ...new Map(
      [...bare, ...full, ...mounted].map((route) => [`${route.method} ${route.path}`, route])
    ).values(),
  ]
  const input: CensusInput = {
    routes,
    rows: ADMISSION_CLASS_TABLE,
    rowOf: admissionRowOf,
    catchAll: CATCH_ALL_REQUESTS,
    literals,
    readSource,
    screened: new Set(PROFILES.flatMap((profile) => screenedOf[profile])),
    screenedRows: Object.keys(SCREENED_ROWS),
  }
  const canaries = canariesOver(input)
  runCanaries(CHECK, canaries, (probeInput) => {
    const found = evaluateAdmissionCensus(probeInput)
    const name = canaries.find((canary) => canary.input === probeInput)?.name ?? ''
    const key = KEY_OF_CANARY[name]
    return key === undefined ? found.length > 0 : found.some((finding) => finding.startsWith(key))
  })
  const findings = evaluateAdmissionCensus(input)
  const baseline = readBaseline<Baseline, typeof BaselineSchema.Encoded>(
    join(ROOT, BASELINE),
    BaselineSchema,
    { check: CHECK, updateCommand: UPDATE }
  )
  const found = new Set(findings)
  const baselined = new Set(baseline.findings.map((entry) => entry.finding))
  if (options.updateBaseline === true) {
    writeBaseline(join(ROOT, BASELINE), {
      findings: baseline.findings.filter((entry) => found.has(entry.finding)),
    })
  }
  censusLine(TAG, [
    `${routes.length} distinct route(s) from 3 boots (bare ${bare.length}, full ${full.length}, mounted under /api/ ${mounted.length})`,
    `${routes.filter((route) => route.path.startsWith('/api/')).length} under /api/`,
    `${ADMISSION_CLASS_TABLE.length} table row(s)`,
    `${CATCH_ALL_REQUESTS.length} catch-all request(s)`,
    `${literals.length} source literal(s) cross-checked`,
    `${input.screened?.size ?? 0} route pair(s) SCREENED before the table (the MCP endpoint at any mount, a webhook, a relay), ${Object.keys(SCREENED_ROWS).length} row(s) standing SCREENED: ${Object.keys(SCREENED_ROWS).join(', ')} (only a declared webhook or relay keeps a write's place)`,
    `${findings.length} finding(s), ${baseline.findings.length} baselined`,
    canaryCensus(canaries),
    'not covered: whether a row gives its routes the RIGHT class (review owns that), and a route mounted only under a config surface no probe declares unless a source literal names it',
  ])
  const failures = [
    ...findings.filter((finding) => !baselined.has(finding)),
    ...baseline.findings
      .filter((entry) => entry.reason.trim() === '')
      .map((entry) => `BASELINE ENTRY WITHOUT reason: ${entry.finding}`),
    ...(options.updateBaseline === true
      ? []
      : baseline.findings
          .filter((entry) => !found.has(entry.finding))
          .map((entry) => `BASELINE ENTRY DRAINED: ${entry.finding}; run \`${UPDATE}\``)),
  ]
  return {
    ok: failures.length === 0,
    report:
      failures.length === 0
        ? ''
        : [
            `${TAG}: ${failures.length} finding(s).`,
            ...failures.map((failure) => `  ${failure}`),
            '',
            `Fix: give the route a row in ${TABLE_FILE} (above the row that would take it), or`,
            'remove a row that classes nothing; the table is product code (spec-implementer).',
            `Never add a finding to ${BASELINE}: it only shrinks.`,
          ].join('\n'),
  }
}

if (import.meta.main) {
  const emitAt = process.argv.indexOf(EMIT_FLAG)
  if (emitAt !== -1) {
    const asked = process.argv[emitAt + 1]
    await emitRoutes(PROFILES.find((profile) => profile === asked) ?? 'bare')
  } else {
    const outcome = await runAdmissionClassCensus({
      updateBaseline: process.argv.includes('--update-baseline'),
    })
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(`${TAG}: every declared route is classed and every row classes a route.`)
  }
}
