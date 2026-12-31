#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Share Door Census — every declared route under one table is exactly one row
 * of the record-share door registry, and every row of the registry is still a
 * declared route.
 *
 * ## Why this check exists
 *
 * A record share opens some doors of the record it names and must leave every
 * other door answering the recipient exactly what it answers a stranger. The
 * matrix spec (`specs/tables/permissions/record-sharing.spec.ts`, the
 * APP-TABLES-SHARE-027 steps) drives each `matrix` row of the registry
 * (`specs/tables/permissions/share-doors.ts`) at every level. Neither notices a
 * route added AFTER them: a new handler under `/api/tables/:tableId` answers
 * requests from its first commit while the matrix stays green, because it never
 * asks it anything. This gate makes that route a red build until its row is
 * decided: what a share opens there, and whether the matrix drives it.
 *
 * ## The contract (the registry's header holds the authoritative copy)
 *
 * 1. Every route the Hono app declares whose path starts with
 *    `/api/tables/:tableId`, or holds `:recordId` anywhere, written
 *    `METHOD path`, is EXACTLY ONE `SHARE_DOORS` row. `ALL` (middleware) is
 *    not a route.
 * 2. A row whose route is no longer declared is stale.
 * 3. A `deferred` row carries a non-empty `reason`; a `matrix` row carries
 *    `send`, and a `matrix` row that opens at a level (`view`, `comment`,
 *    `edit`, `full`) carries the `openStatus` the open door answers.
 * 4. `OUTSIDE_SHARE_DOORS` is not empty and each of its entries says how it is
 *    `held`.
 * 5. Every `.get|.post|.put|.patch|.delete('/api/tables/:tableId…')` literal
 *    under `src/presentation/` is a mounted route: one that is not means the
 *    probe app misses a config surface that gates the mount, and the set this
 *    gate diffs is short.
 *
 * HOW THE ROUTES ARE ENUMERATED: by booting the real server composition
 * (`createHonoApp`) for a probe app in a child process and reading Hono's own
 * route table, as `Admin MCP Parity` does. A source scan would have to model
 * the route chain; the boot cannot disagree with what is served.
 *
 * ENFORCING against a DRAIN-ONLY baseline,
 * `scripts/baselines/share-door-census-baseline.json`: the routes that have no
 * row. A baselined route that gains a row, or stops being declared, fails until
 * its entry is removed, so the list only shrinks. Skip flag:
 * `--skip-share-door-census`.
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { Data, Effect } from 'effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  OUTSIDE_SHARE_DOORS,
  SHARE_DOORS,
  type ShareDoor,
} from '../../specs/tables/permissions/share-doors'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import type { DriftOutcome } from '../lib/drift-types'

const TAG = 'Share Door Census'
const CHECK = 'check-share-door-census'
const ROOT = resolve(import.meta.dir, '../..')
const SELF = resolve(import.meta.dir, 'check-share-door-census.ts')
const REGISTRY = 'specs/tables/permissions/share-doors.ts'
export const BASELINE = 'scripts/baselines/share-door-census-baseline.json'
const TABLE_PREFIX = '/api/tables/:tableId'
const EMIT_FLAG = '--emit-table-routes'
export const PROBE_SENTINEL = 'SHARE_DOOR_CENSUS_PROBE '
const PROBE_TIMEOUT_MS = 90_000
/** A reading under this is a probe that booted a fraction of the API. */
const MIN_MOUNTED_TABLE_ROUTES = 40
/** Floor of the same kind. */
const MIN_SOURCE_LITERALS = 20

/** A baselined route, and why it is waiting. */
export interface BaselinedRoute {
  readonly route: string
  readonly reason: string
}

export interface ShareDoorCensusInput {
  /** Every declared route under {@link TABLE_PREFIX}, as `METHOD path`. */
  readonly mounted: readonly string[]
  readonly doors: readonly ShareDoor[]
  readonly outside: readonly { readonly door: string; readonly held: string }[]
  /** The route literals under `src/presentation/`, as `METHOD path`, with their file. */
  readonly literals: readonly { readonly route: string; readonly file: string }[]
  readonly baseline: readonly BaselinedRoute[]
}

const OPENING = new Set(['view', 'comment', 'edit', 'full'])

const blank = (text: string | undefined): boolean => text === undefined || text.trim() === ''

/** The failures, each one line; empty when the registry is complete. */
export const evaluateShareDoorCensus = (input: ShareDoorCensusInput): readonly string[] => {
  const mounted = new Set(input.mounted)
  const counts = input.doors.reduce(
    (acc, door) => acc.set(door.route, (acc.get(door.route) ?? 0) + 1),
    new Map<string, number>()
  )
  const baselined = new Set(input.baseline.map((entry) => entry.route))
  return [
    ...input.mounted
      .filter((route) => !counts.has(route) && !baselined.has(route))
      .map((route) => `NO ROW: ${route} is declared and has no row in ${REGISTRY}`),
    ...[...counts.entries()]
      .filter(([, count]) => count > 1)
      .map(([route, count]) => `DUPLICATE ROW: ${route} has ${count} rows in ${REGISTRY}`),
    ...[...counts.keys()]
      .filter((route) => !mounted.has(route))
      .map((route) => `STALE ROW: ${route} is no longer declared by the Hono app`),
    ...input.doors.flatMap((door) => [
      ...(door.coverage === 'deferred' && blank(door.reason)
        ? [`DEFERRED WITHOUT REASON: ${door.route}`]
        : []),
      ...(door.coverage === 'matrix' && door.send === undefined
        ? [`MATRIX ROW WITHOUT send: ${door.route}`]
        : []),
      ...(door.coverage === 'matrix' && OPENING.has(door.opens) && door.openStatus === undefined
        ? [`OPENING ROW WITHOUT openStatus: ${door.route} opens at ${door.opens}`]
        : []),
    ]),
    ...(input.outside.length === 0 ? ['OUTSIDE_SHARE_DOORS is empty'] : []),
    ...input.outside
      .filter((entry) => blank(entry.held))
      .map((entry) => `OUTSIDE DOOR WITHOUT held: ${entry.door || '(unnamed)'}`),
    ...input.literals
      .filter((literal) => !mounted.has(literal.route))
      .map(
        (literal) =>
          `UNMOUNTED LITERAL: ${literal.route} (${literal.file}) is not in the probe's route ` +
          'table: the probe app misses a config surface that gates this mount'
      ),
    ...input.baseline
      .filter((entry) => blank(entry.reason))
      .map((entry) => `BASELINE ENTRY WITHOUT reason: ${entry.route}`),
    ...input.baseline
      .filter((entry) => counts.has(entry.route) || !mounted.has(entry.route))
      .map(
        (entry) =>
          `BASELINE ENTRY DRAINED: ${entry.route} ${counts.has(entry.route) ? 'now has a row' : 'is no longer declared'}; remove it from ${BASELINE}`
      ),
  ]
}

const LITERAL = /\.(get|post|put|patch|delete)\(\s*(['"`])(\/api\/tables\/:tableId[^'"`$]*)\2/g

/** The table-route literals of one source text, as `METHOD path`. */
export const scanTableRouteLiterals = (source: string): readonly string[] =>
  [...source.matchAll(LITERAL)].map(
    (match) => `${(match[1] ?? '').toUpperCase()} ${match[3] ?? ''}`
  )

const walkSources = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return walkSources(full)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : []
  })

const collectLiterals = (): ShareDoorCensusInput['literals'] =>
  walkSources(join(ROOT, 'src', 'presentation')).flatMap((file) =>
    scanTableRouteLiterals(readFileSync(file, 'utf8')).map((route) => ({
      route,
      file: relative(ROOT, file),
    }))
  )

/** The declared share-door routes of a raw Hono route table (rule 1), deduplicated and sorted. */
export const toTableRoutes = (
  routes: readonly { readonly method: string; readonly path: string }[]
): readonly string[] =>
  [
    ...new Set(
      routes
        .filter(
          (route) =>
            route.method !== 'ALL' &&
            (route.path.startsWith(TABLE_PREFIX) || route.path.includes(':recordId'))
        )
        .map((route) => `${route.method} ${route.path}`)
    ),
  ].toSorted((a, b) => a.localeCompare(b))

const readBaseline = (): readonly BaselinedRoute[] =>
  (JSON.parse(readFileSync(join(ROOT, BASELINE), 'utf8')) as { routes: BaselinedRoute[] }).routes

/** Child mode: boot the real composition for the probe app and print its table routes. */
const emitTableRoutes = async (): Promise<void> => {
  const { Schema } = await import('effect')
  const { AppSchema } = await import('@/domain/models/app')
  const { createDomainRuntime } = await import('@/infrastructure/server/domain-runtime')
  const { createHonoApp } = await import('@/infrastructure/server/compose-hono-app')
  const app = Schema.decodeSync(AppSchema)({
    name: 'share-door-probe',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      { id: 1, name: 'budgets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    ],
  })
  const context = await createDomainRuntime(app).context()
  const hono = await createHonoApp({
    app,
    domainContext: context,
    renderPage: () => '',
    renderNotFoundPage: () => '',
    renderErrorPage: () => '',
  })
  await Bun.write(Bun.stdout, `${PROBE_SENTINEL}${JSON.stringify(toTableRoutes(hono.routes))}\n`)
  process.exit(0)
}

class ShareDoorProbeError extends Data.TaggedError('ShareDoorProbeError')<{
  readonly message: string
}> {}

/** Read the child's payload off its stdout. Throws when there is none. */
export const parseProbeOutput = (stdout: string): readonly string[] => {
  const line = stdout.split('\n').find((candidate) => candidate.startsWith(PROBE_SENTINEL))
  if (line === undefined) throw new Error(`${CHECK}: the route probe printed no payload line`)
  const parsed: unknown = JSON.parse(line.slice(PROBE_SENTINEL.length))
  if (!Array.isArray(parsed) || !parsed.every((route) => typeof route === 'string')) {
    throw new TypeError(`${CHECK}: the route probe payload is not a list of routes`)
  }
  return parsed
}

/** Spawn the child in a scoped temp cwd and parse what it printed. */
const probe: Effect.Effect<readonly string[], ShareDoorProbeError> = Effect.scoped(
  Effect.gen(function* () {
    const cwd = yield* Effect.acquireRelease(
      Effect.sync(() => mkdtempSync(join(tmpdir(), 'sovrium-share-door-census-'))),
      (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true }))
    )
    const result = yield* spawn([process.execPath, SELF, EMIT_FLAG], {
      cwd,
      timeout: PROBE_TIMEOUT_MS,
      throwOnError: false,
      env: {
        PATH: process.env['PATH'] ?? '',
        HOME: process.env['HOME'] ?? cwd,
        TMPDIR: tmpdir(),
        DATABASE_URL: ':memory:',
      },
    }).pipe(
      Effect.provide(CommandServiceLive),
      Effect.mapError(
        (error) =>
          new ShareDoorProbeError({
            message: `${CHECK}: the route probe could not run (${error._tag}).`,
          })
      )
    )
    if (result.exitCode !== 0) {
      return yield* new ShareDoorProbeError({
        message: `${CHECK}: the route probe exited ${result.exitCode}.\n${result.stderr.slice(-2000)}`,
      })
    }
    return yield* Effect.try({
      try: () => parseProbeOutput(result.stdout),
      catch: (cause) =>
        new ShareDoorProbeError({
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    })
  })
)

/** Consumed by the `check-drift.ts` orchestrator. */
export const runShareDoorCensus = async (): Promise<DriftOutcome> => {
  const mounted = await Effect.runPromise(probe)
  const literals = collectLiterals()
  assertFloors([
    {
      check: CHECK,
      name: `declared route(s) under ${TABLE_PREFIX} or holding :recordId`,
      actual: mounted.length,
      min: MIN_MOUNTED_TABLE_ROUTES,
      why: 'The probe booted a fraction of the API: fix the boot in emitTableRoutes.',
    },
    {
      check: CHECK,
      name: `${TABLE_PREFIX} route literal(s) under src/presentation/`,
      actual: literals.length,
      min: MIN_SOURCE_LITERALS,
      why: 'The literal scan stopped matching, so an unmounted route could not be seen.',
    },
  ])
  const baseline = readBaseline()
  censusLine(TAG, [
    `${mounted.length} declared route(s) under ${TABLE_PREFIX} or holding :recordId`,
    `${SHARE_DOORS.length} SHARE_DOORS row(s)`,
    `${OUTSIDE_SHARE_DOORS.length} outside door(s)`,
    `${literals.length} source literal(s) cross-checked`,
    `${baseline.length} route(s) baselined without a row`,
    'not covered: whether a matrix row drives the door it names (the spec run owns that), and doors mounted only under a config surface the probe app does not declare unless a source literal names them',
  ])
  const failures = evaluateShareDoorCensus({
    mounted,
    doors: SHARE_DOORS,
    outside: OUTSIDE_SHARE_DOORS,
    literals,
    baseline,
  })
  return {
    ok: failures.length === 0,
    report:
      failures.length === 0
        ? ''
        : [
            `${TAG}: ${failures.length} finding(s).`,
            ...failures.map((failure) => `  ${failure}`),
            '',
            `Fix: decide the route's row in ${REGISTRY} (what a share opens there, and whether the`,
            'matrix drives it, or a deferred row with its reason); the registry is',
            "product-specs-architect's. Never add a route to the baseline: it only shrinks.",
          ].join('\n'),
  }
}

if (import.meta.main) {
  if (process.argv.includes(EMIT_FLAG)) {
    await emitTableRoutes()
  } else {
    const outcome = await runShareDoorCensus()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(`${TAG}: every declared share-door route is one row of ${REGISTRY}.`)
  }
}
