#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Admin MCP Parity Drift Checker
 *
 * Holds the static half of ADR-022 A9 / DEC-292: every admin read the HTTP API
 * answers is answered by exactly one MCP admin read tool, and nothing else is.
 *
 *   route -> registry   a mounted `GET /api/admin/*` that is in none of the
 *                       three classifications below. The console can read it;
 *                       an admin's assistant cannot.
 *   registry -> route   a registry entry no mounted `GET` answers. Its MCP tool
 *                       is offered for a read the HTTP API no longer has.
 *
 * Every mounted admin `GET` is exactly one of:
 *
 *   - a READ — an entry of the admin read registry (`ADMIN_READ_OPERATIONS`),
 *     which compiles its MCP tool;
 *   - an ACTION (`ADMIN_GET_ACTIONS`) — a GET that changes state (an OAuth
 *     callback), so no read tool mirrors it;
 *   - an ARCHIVE (`ADMIN_GET_ARCHIVES`) — a binary download whose content is
 *     already readable over MCP through registry reads. It names those reads'
 *     tool suffixes (`mcpEquivalent`), and every one must be a registry entry,
 *     so an archive can never outlive its readable equivalent.
 *
 * All three lists live in `src/application/use-cases/admin/admin-read-registry.ts`.
 * A route leaves the read family by being CLASSIFIED there, in source, with a
 * reason — never by an entry in this file. There is no ignore list, and
 * DEC-292 forbids one.
 *
 * The other findings are the same invariant read more strictly:
 *
 *   - a registry path mounted by MORE than one `GET` handler: Hono answers with
 *     the first, so the route may be a hand-written handler while the tool runs
 *     the registry binding — two answers to one read;
 *   - two registry entries sharing an id, a path or a tool suffix;
 *   - a path that is both a registry entry and a declared action;
 *   - a declared action that is not a mounted admin `GET` (stale classification);
 *   - an archive that is not mounted, that is declared twice, or whose path is
 *     also a read or an action;
 *   - an archive with no `mcpEquivalent`, or naming a suffix no registry entry
 *     declares (an orphan: the zip would be the only way to that content);
 *   - a compiled MCP admin read tool set that differs from the registry's;
 *   - an `/api/admin/*` GET literal in `src/` that the probe did not mount: the
 *     probe app is missing a config surface that gates that mount (or the route
 *     module is chained nowhere), so the mounted set this gate diffs is short.
 *
 * HOW THE MOUNTED ROUTES ARE ENUMERATED
 * -------------------------------------
 * By booting the REAL server composition (`createHonoApp`, the function
 * `createServer` uses) for a probe app and reading Hono's own route table
 * (`app.routes`). A source scan would have to model the chain in
 * `presentation/api/admin/routes.ts`, the registry-driven mounts in
 * `read-operation-routes.ts`, and the invitation routes that Better Auth's
 * composition chains outside that file; the first time the model and the
 * router disagreed this gate would go quietly green. The route table IS what a
 * request is matched against.
 *
 * The boot runs in a CHILD process (this file with `--emit-mounted-routes`),
 * because a boot is process-global: it reads `DATABASE_URL`, opens a database,
 * and writes beside its cwd. The child gets a fresh temp cwd (no `.env` is
 * loaded, nothing lands in the checkout), `DATABASE_URL=:memory:`, and a
 * curated environment, so the developer's shell cannot change which routes
 * mount. It prints one sentinel-prefixed JSON line and exits. ~1-2s.
 *
 * The probe app declares every config surface that gates an admin `GET` mount.
 * Today that is `auth` (the invitation lifecycle routes mount only with it)
 * and `auth.organizations` (`GET /api/admin/organizations`, a registry entry
 * with a `servedWhen`). A surface the probe misses is noticed: its registry
 * entry has no mounted route, or its source literal is not in the route table.
 *
 * WHAT IT DELIBERATELY DOES NOT CHECK (echoed on every run):
 *   1. Behaviour. That the tool answers what the route answers, writes the same
 *      audit event and redacts the same fields is the E2E half
 *      (`specs/ai/mcp/server-admin-parity/`).
 *   2. Non-GET admin routes. Actions over MCP await their own decision.
 *   3. A source-literal scan sees `.get('/api/admin...')` literals only; a path
 *      built at runtime is visible to the route table but not to that canary.
 *
 * Usage:
 *   bun run scripts/drift/check-admin-mcp-parity-drift.ts [--quiet] [--list]
 *
 * Exit codes: 0 parity holds, 1 drift, 2 unexpected error (the probe broke).
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { Data, Effect } from 'effect'
import {
  ADMIN_GET_ACTIONS,
  ADMIN_GET_ARCHIVES,
  enumerateAdminReadOperations,
} from '@/application/use-cases/admin/admin-read-registry'
import { adminReadToolName } from '@/domain/models/app/admin/admin-mcp-read-tools'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertFloor } from '../lib/drift/floors'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'
import type {
  AdminGetAction,
  AdminGetArchive,
  AdminReadOperationSummary,
} from '@/application/use-cases/admin/admin-read-registry'

// =============================================================================
// Constants
// =============================================================================

const CHECK = 'check-admin-mcp-parity-drift'
const ROOT = resolve(import.meta.dir, '../..')
const SELF = resolve(import.meta.dir, 'check-admin-mcp-parity-drift.ts')
const ADMIN_PREFIX = '/api/admin/'

/** The child-mode flag: boot the probe, print the route table, exit. */
const EMIT_FLAG = '--emit-mounted-routes'
/** Prefix of the one stdout line the child's payload rides on. */
export const PROBE_SENTINEL = 'ADMIN_MCP_PARITY_PROBE '
/** The probe app's name; it only shapes the compiled tool names. */
const PROBE_APP_NAME = 'parity_probe'
const PROBE_TIMEOUT_MS = 90_000

/**
 * Anti-tooling-bug floor on the mounted admin GET routes. This population does
 * NOT shrink as the backlog drains (routes move onto the registry, they do not
 * disappear), so a floor is sound. A boot that mounted a fraction of the API
 * reads as "the probe broke", not as parity.
 */
const MIN_MOUNTED_ADMIN_GETS = 40
/** A floor on the registry: it holds at least the four automation reads. */
const MIN_REGISTRY_ENTRIES = 4

const SCOPE_NOTES: readonly string[] = [
  'behaviour parity (answers, audit events, redaction) is the E2E half',
  'non-GET admin routes (actions over MCP are undecided)',
  'the source-literal canary sees literal `.get(` paths only',
]

// =============================================================================
// Types
// =============================================================================

/** One GET path of the route table, with how many GET handlers it carries. */
interface MountedGet {
  readonly path: string
  readonly handlers: number
}

/** What the child prints. */
interface ProbeResult {
  readonly mounted: readonly MountedGet[]
  readonly tools: readonly string[]
}

type FindingKind =
  | 'unclassified-route'
  | 'unmounted-entry'
  | 'shadowed-entry'
  | 'duplicate-entry'
  | 'action-and-entry'
  | 'stale-action'
  | 'stale-archive'
  | 'archive-conflict'
  | 'orphan-archive'
  | 'tool-drift'
  | 'unmounted-literal'

interface Finding {
  readonly kind: FindingKind
  readonly subject: string
  readonly detail: string
}

export interface ParityInput {
  readonly mounted: readonly MountedGet[]
  readonly registry: readonly AdminReadOperationSummary[]
  readonly actions: readonly AdminGetAction[]
  readonly archives: readonly AdminGetArchive[]
  /** Compiled MCP admin read tool names, as the MCP server would offer them. */
  readonly tools: readonly string[]
  /** `{app}_admin_<suffix>` for the probe app. */
  readonly toolName: (suffix: string) => string
  /** `/api/admin/*` GET path literals found in `src/` (with their file). */
  readonly literals: readonly { readonly path: string; readonly file: string }[]
}

// =============================================================================
// The diff (pure)
// =============================================================================

/** `/api/admin/x/:id` → `/api/admin/x/:` — for a "same route, other param name" hint. */
const shapeOf = (path: string): string => path.replaceAll(/:[A-Za-z0-9_]+/g, ':')

const duplicates = (values: readonly string[]): readonly string[] =>
  [...new Set(values.filter((value, index) => values.indexOf(value) !== index))].toSorted()

const registryFindings = (registry: ParityInput['registry']): readonly Finding[] => [
  ...(['id', 'path', 'toolSuffix'] as const).flatMap((key) =>
    duplicates(registry.map((entry) => entry[key])).map((value) => ({
      kind: 'duplicate-entry' as const,
      subject: value,
      detail: `two or more registry entries share this ${key}`,
    }))
  ),
  ...registry
    .filter((entry) => entry.method !== 'get' || !entry.path.startsWith(ADMIN_PREFIX))
    .map((entry) => ({
      kind: 'duplicate-entry' as const,
      subject: entry.path,
      detail: `registry entry \`${entry.id}\` is not a GET under ${ADMIN_PREFIX}`,
    })),
]

const routeFindings = (input: ParityInput): readonly Finding[] => {
  const mountedPaths = new Set(input.mounted.map((route) => route.path))
  const registryPaths = new Set(input.registry.map((entry) => entry.path))
  const actionPaths = new Set(input.actions.map((action) => action.path))
  const archivePaths = new Set(input.archives.map((archive) => archive.path))

  const unclassified = input.mounted
    .filter(
      (route) =>
        !registryPaths.has(route.path) &&
        !actionPaths.has(route.path) &&
        !archivePaths.has(route.path)
    )
    .map((route) => {
      const sameShape = input.registry.find((entry) => shapeOf(entry.path) === shapeOf(route.path))
      return {
        kind: 'unclassified-route' as const,
        subject: `GET ${route.path}`,
        detail:
          sameShape === undefined
            ? 'no registry entry serves it and it is not a declared action or archive'
            : `registry entry \`${sameShape.id}\` spells it \`${sameShape.path}\` — the path parameter names must match`,
      }
    })

  const unmounted = input.registry
    .filter((entry) => !mountedPaths.has(entry.path))
    .map((entry) => ({
      kind: 'unmounted-entry' as const,
      subject: `GET ${entry.path}`,
      detail: `registry entry \`${entry.id}\` (tool \`${entry.toolSuffix}\`) is not a mounted route`,
    }))

  const shadowed = input.mounted
    .filter((route) => registryPaths.has(route.path) && route.handlers > 1)
    .map((route) => ({
      kind: 'shadowed-entry' as const,
      subject: `GET ${route.path}`,
      detail: `${route.handlers} GET handlers are mounted on it; the registry binding must be the only one`,
    }))

  const both = input.actions
    .filter((action) => registryPaths.has(action.path))
    .map((action) => ({
      kind: 'action-and-entry' as const,
      subject: `GET ${action.path}`,
      detail: 'declared both a read (registry) and an action (ADMIN_GET_ACTIONS)',
    }))

  const stale = [
    ...input.actions
      .filter((action) => !mountedPaths.has(action.path))
      .map((action) => ({
        kind: 'stale-action' as const,
        subject: `GET ${action.path}`,
        detail: 'declared an admin GET action, but no such GET route is mounted',
      })),
    ...duplicates(input.actions.map((action) => action.path)).map((path) => ({
      kind: 'stale-action' as const,
      subject: `GET ${path}`,
      detail: 'declared more than once in ADMIN_GET_ACTIONS',
    })),
  ]

  const literals = input.literals
    .filter((literal) => !mountedPaths.has(literal.path))
    .map((literal) => ({
      kind: 'unmounted-literal' as const,
      subject: `GET ${literal.path}`,
      detail:
        `registered in ${literal.file} but not mounted by the probe — the probe app lacks the ` +
        'config surface that gates it, or the module is chained nowhere',
    }))

  return [...unclassified, ...unmounted, ...shadowed, ...both, ...stale, ...literals]
}

const archiveFindings = (input: ParityInput): readonly Finding[] => {
  const mountedPaths = new Set(input.mounted.map((route) => route.path))
  const registryPaths = new Set(input.registry.map((entry) => entry.path))
  const actionPaths = new Set(input.actions.map((action) => action.path))
  const suffixes = new Set(input.registry.map((entry) => entry.toolSuffix))
  return [
    ...input.archives
      .filter((archive) => !mountedPaths.has(archive.path))
      .map((archive) => ({
        kind: 'stale-archive' as const,
        subject: `GET ${archive.path}`,
        detail: 'declared an admin GET archive, but no such GET route is mounted',
      })),
    ...input.archives.flatMap((archive) =>
      [
        ...(registryPaths.has(archive.path) ? ['a registry read'] : []),
        ...(actionPaths.has(archive.path) ? ['an action (ADMIN_GET_ACTIONS)'] : []),
      ].map((other) => ({
        kind: 'archive-conflict' as const,
        subject: `GET ${archive.path}`,
        detail: `declared both an archive (ADMIN_GET_ARCHIVES) and ${other}`,
      }))
    ),
    ...duplicates(input.archives.map((archive) => archive.path)).map((path) => ({
      kind: 'archive-conflict' as const,
      subject: `GET ${path}`,
      detail: 'declared more than once in ADMIN_GET_ARCHIVES',
    })),
    ...input.archives.flatMap((archive) =>
      archive.mcpEquivalent.length === 0
        ? [
            {
              kind: 'orphan-archive' as const,
              subject: `GET ${archive.path}`,
              detail: 'names no mcpEquivalent — its content would be reachable by the zip alone',
            },
          ]
        : archive.mcpEquivalent
            .filter((suffix) => !suffixes.has(suffix))
            .map((suffix) => ({
              kind: 'orphan-archive' as const,
              subject: `GET ${archive.path}`,
              detail: `mcpEquivalent \`${suffix}\` is the tool suffix of no registry entry`,
            }))
    ),
  ]
}

const toolFindings = (input: ParityInput): readonly Finding[] => {
  const expected = input.registry.map((entry) => input.toolName(entry.toolSuffix))
  const expectedSet = new Set(expected)
  const actualSet = new Set(input.tools)
  return [
    ...expected
      .filter((name) => !actualSet.has(name))
      .map((name) => ({
        kind: 'tool-drift' as const,
        subject: name,
        detail: 'a registry entry whose tool the MCP server does not compile',
      })),
    ...input.tools
      .filter((name) => !expectedSet.has(name))
      .map((name) => ({
        kind: 'tool-drift' as const,
        subject: name,
        detail: 'an MCP admin read tool no registry entry declares',
      })),
    ...duplicates(input.tools).map((name) => ({
      kind: 'tool-drift' as const,
      subject: name,
      detail: 'compiled more than once',
    })),
  ]
}

/** Every finding, in a stable order. Empty means parity holds. */
export const findParityFindings = (input: ParityInput): readonly Finding[] => [
  ...registryFindings(input.registry),
  ...routeFindings(input),
  ...archiveFindings(input),
  ...toolFindings(input),
]

const HEADINGS: Readonly<Record<FindingKind, string>> = {
  'unclassified-route': 'Admin GET routes with no MCP read tool',
  'unmounted-entry': 'Registry entries no mounted GET route answers',
  'shadowed-entry': 'Registry routes also served by another GET handler',
  'duplicate-entry': 'Malformed or duplicated registry entries',
  'action-and-entry': 'Paths classified both a read and an action',
  'stale-action': 'Stale admin GET action declarations',
  'stale-archive': 'Stale admin GET archive declarations',
  'archive-conflict': 'Archives also classified a read or an action, or declared twice',
  'orphan-archive': 'Archives whose content has no MCP read tool',
  'tool-drift': 'MCP admin read tools out of step with the registry',
  'unmounted-literal': 'Admin GET literals in src/ the probe did not mount',
}

export const formatFindings = (findings: readonly Finding[]): string => {
  if (findings.length === 0) return ''
  const kinds = [...new Set(findings.map((finding) => finding.kind))]
  const sections = kinds.map((kind) => {
    const rows = findings.filter((finding) => finding.kind === kind)
    return [
      `${HEADINGS[kind]} (${rows.length}):`,
      ...rows.map((finding) => `  ${finding.subject} — ${finding.detail}`),
    ].join('\n')
  })
  return [
    `Admin MCP Parity: ${findings.length} finding(s).`,
    '',
    ...sections.flatMap((section) => [section, '']),
    'Fix: serve every admin read from ONE entry in an area `*-read-operations.ts` appended to',
    'ADMIN_READ_OPERATIONS (the route, its OpenAPI operation and its MCP tool all follow), and',
    'delete the hand-written route it replaces. A GET that changes state is classified in',
    'ADMIN_GET_ACTIONS with its reason. A binary download whose content registry reads already',
    "carry is classified in ADMIN_GET_ARCHIVES, naming those reads' tool suffixes in",
    'mcpEquivalent. All three live in',
    'src/application/use-cases/admin/admin-read-registry.ts. There is no ignore list (DEC-292).',
  ].join('\n')
}

// =============================================================================
// Probe parsing + the source-literal scan (pure / plain fs)
// =============================================================================

/** Group a raw Hono route table into admin GET paths with their handler counts. */
export const toMountedGets = (
  routes: readonly { readonly method: string; readonly path: string }[]
): readonly MountedGet[] => {
  const counts = routes
    .filter((route) => route.method === 'GET' && route.path.startsWith(ADMIN_PREFIX))
    .reduce((acc, route) => acc.set(route.path, (acc.get(route.path) ?? 0) + 1), new Map())
  return [...counts.entries()]
    .map(([path, handlers]) => ({ path, handlers }))
    .toSorted((a, b) => a.path.localeCompare(b.path))
}

/** Read the child's payload off its stdout. Throws when there is none. */
export const parseProbeOutput = (stdout: string): ProbeResult => {
  const line = stdout.split('\n').find((candidate) => candidate.startsWith(PROBE_SENTINEL))
  if (line === undefined) {
    throw new Error(`${CHECK}: the route probe printed no \`${PROBE_SENTINEL.trim()}\` line`)
  }
  const parsed = JSON.parse(line.slice(PROBE_SENTINEL.length)) as ProbeResult
  if (!Array.isArray(parsed.mounted) || !Array.isArray(parsed.tools)) {
    throw new TypeError(`${CHECK}: the route probe payload is not { mounted[], tools[] }`)
  }
  return parsed
}

const ADMIN_GET_LITERAL = /\.get\(\s*(['"`])(\/api\/admin\/[^'"`$]*)\1/g

/** `.get('/api/admin/…')` literals in one source text. */
export const scanAdminGetLiterals = (source: string): readonly string[] =>
  [...source.matchAll(ADMIN_GET_LITERAL)].map((match) => match[2] ?? '')

const walkSources = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return walkSources(full)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : []
  })

const collectLiterals = (): ParityInput['literals'] =>
  walkSources(join(ROOT, 'src', 'presentation')).flatMap((file) =>
    scanAdminGetLiterals(readFileSync(file, 'utf8')).map((path) => ({
      path,
      file: relative(ROOT, file),
    }))
  )

// =============================================================================
// The probe (child process)
// =============================================================================

/**
 * Child mode: boot the real composition for the probe app and print its admin
 * GET route table plus the compiled MCP admin read tools. Imported lazily so
 * the orchestrator's process never loads the server.
 */
const emitMountedRoutes = async (): Promise<void> => {
  const { Schema } = await import('effect')
  const { AppSchema } = await import('@/domain/models/app')
  const { createDomainRuntime } = await import('@/infrastructure/server/domain-runtime')
  const { createHonoApp } = await import('@/infrastructure/server/compose-hono-app')
  const { compileAdminReadTools } = await import('@/presentation/api/mcp/admin-reads')

  const app = Schema.decodeSync(AppSchema)({
    name: PROBE_APP_NAME,
    // The one config surface that gates an admin GET mount today: `auth`
    // mounts the invitation reads, and `auth.organizations` mounts
    // `GET /api/admin/organizations`.
    auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
  })
  const runtime = createDomainRuntime(app)
  const context = await runtime.context()
  const honoApp = await createHonoApp({
    app,
    domainContext: context,
    renderPage: () => '',
    renderNotFoundPage: () => '',
    renderErrorPage: () => '',
  })
  const result: ProbeResult = {
    mounted: toMountedGets(honoApp.routes),
    tools: compileAdminReadTools({ app, exposeInternals: true }).map((tool) => tool.name),
  }
  await Bun.write(Bun.stdout, `${PROBE_SENTINEL}${JSON.stringify(result)}\n`)
  process.exit(0)
}

/** The probe could not produce a route table: a broken instrument, never a verdict. */
class AdminParityProbeError extends Data.TaggedError('AdminParityProbeError')<{
  readonly message: string
}> {}

/** Spawn the child in a scoped temp cwd and parse what it printed. */
const probe: Effect.Effect<ProbeResult, AdminParityProbeError> = Effect.scoped(
  Effect.gen(function* () {
    const cwd = yield* Effect.acquireRelease(
      Effect.sync(() => mkdtempSync(join(tmpdir(), 'sovrium-admin-mcp-parity-'))),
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
          new AdminParityProbeError({
            message: `${CHECK}: the route probe could not run (${error._tag}).`,
          })
      )
    )
    if (result.exitCode !== 0) {
      return yield* new AdminParityProbeError({
        message: `${CHECK}: the route probe exited ${result.exitCode}.\n${result.stderr.slice(-2000)}`,
      })
    }
    return yield* Effect.try({
      try: () => parseProbeOutput(result.stdout),
      catch: (cause) =>
        new AdminParityProbeError({
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    })
  })
)

// =============================================================================
// Entry points
// =============================================================================

const toolName = (suffix: string): string => adminReadToolName(PROBE_APP_NAME, suffix)

const gatherInput = async (): Promise<ParityInput> => {
  const result = await Effect.runPromise(probe)
  const registry = enumerateAdminReadOperations()
  assertFloor({
    check: CHECK,
    name: 'mounted GET /api/admin/* route(s)',
    actual: result.mounted.length,
    min: MIN_MOUNTED_ADMIN_GETS,
    why: 'The probe booted a fraction of the API — fix the boot in emitMountedRoutes.',
  })
  assertFloor({
    check: CHECK,
    name: 'admin read registry entr(ies)',
    actual: registry.length,
    min: MIN_REGISTRY_ENTRIES,
    why: 'The registry import no longer resolves to ADMIN_READ_OPERATIONS.',
  })
  return {
    mounted: result.mounted,
    registry,
    actions: ADMIN_GET_ACTIONS,
    archives: ADMIN_GET_ARCHIVES,
    tools: result.tools,
    toolName,
    literals: collectLiterals(),
  }
}

/** Consumed by the `check-drift.ts` orchestrator. */
export const runAdminMcpParityDrift = async (): Promise<DriftOutcome> => {
  const input = await gatherInput()
  const classified = input.registry.length + input.actions.length + input.archives.length
  scopeNote(
    'admin-mcp-parity',
    `  Admin MCP Parity scope — ${input.mounted.length} mounted admin GET route(s), ` +
      `${input.registry.length} registry read(s), ${input.actions.length} declared action(s), ` +
      `${input.archives.length} declared archive(s), ` +
      `${classified} classified, ${input.literals.length} source GET literal(s) cross-checked; ` +
      `not covered: ${SCOPE_NOTES.join('; ')}.`
  )
  const findings = findParityFindings(input)
  return { ok: findings.length === 0, report: formatFindings(findings) }
}

const main = async (): Promise<void> => {
  if (process.argv.includes(EMIT_FLAG)) {
    await emitMountedRoutes()
    return
  }
  if (process.argv.includes('--list')) {
    const input = await gatherInput()
    const registryPaths = new Set(input.registry.map((entry) => entry.path))
    const actionPaths = new Set(input.actions.map((action) => action.path))
    const archivePaths = new Set(input.archives.map((archive) => archive.path))
    input.mounted.forEach((route) => {
      const label = registryPaths.has(route.path)
        ? 'read   '
        : actionPaths.has(route.path)
          ? 'action '
          : archivePaths.has(route.path)
            ? 'archive'
            : 'none   '
      console.log(`${label} GET ${route.path}`)
    })
    return
  }
  const outcome = await runAdminMcpParityDrift()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  if (!process.argv.includes('--quiet')) {
    console.log(
      'Admin MCP Parity: every admin GET route is one MCP read, a declared action or an archive.'
    )
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`${CHECK} failed: ${message}`)
    process.exit(2)
  })
}
