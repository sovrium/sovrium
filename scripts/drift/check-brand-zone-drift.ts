#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Brand Zone Drift Check
 *
 * Asserts that each TEMPLATE app's zone map describes the routes the app
 * actually declares. Two assertions:
 *
 *   (a) COVERAGE  — every declared route matches at least one zone pattern.
 *   (b) LIVENESS  — every zone pattern matches at least one declared route.
 *
 * A zone carries a route set and a voice, never an accent budget (ADR-045
 * D11/D12).
 *
 * THE ROSTER IS THE TEMPLATE APPS (ADR-045)
 *   `src/templates/<slug>/app.yaml`, whose `design` is a `$ref` to its `config/design.yaml` — the zone map is
 *   read off that resolved config. The operator console is not on the roster:
 *   its design is shadcn's. A template whose config declares no `design.zones`
 *   is SKIPPED LOUDLY — named in the scope line on every run — rather than
 *   reported: zones are an opt-in a template takes when it has two registers to
 *   separate. The FLOOR is that at least one template declares a map; below that
 *   the reader is reading the wrong key, and the check throws.
 *
 * THE MAP IS `design.zones[]`, AND IT IS THE ONLY MAP
 *   Both assertions evaluate the TYPED map, read off the app's own config. There is no second spelling to
 *   disagree with.
 *
 * ONE SEMANTIC THE MAP CARRIES
 *   `zone: 'none'` IS A RESERVED WORD meaning "belongs to no zone". A route it
 *   governs COUNTS AS COVERED — (a) does not flag it — and the zone carries no
 *   voice. `/404` is the case it was written for: belonging to no zone, it
 *   carries no posture.
 *
 * WHY FORMS ARE NOT OPTIONAL IN THE ROUTE SET
 *   A `pages[]`-only enumeration would report a form-only public CTA as a route that does not exist, and a zone entry
 *   naming it as dead. The route set is `pages[].path` ∪ `/forms/{forms[].name}` ∪
 *   `forms[].path` ∪ `redirects[].from`: every form is served at its canonical
 *   `/forms/{name}` whatever else is configured, and at its custom `path` AS WELL
 *   when one is set.
 *
 * THE PATTERN GRAMMAR
 *   Stated totally in `../lib/zone-patterns`, which owns it, along with the
 *   tri-state reader the map is loaded through.
 *
 * ANTI-SILENT-PASS MECHANISMS
 *   1. Route extraction is TRI-STATE: `read` / `no-routes` (a VERIFIED zero) /
 *      `unreadable`, which is always a hard finding. `design.zones` is
 *      tri-state too: `declared` / `absent` (a VERIFIED "no map" — the loud
 *      skip) / `malformed` (an UNKNOWN, always a finding).
 *   2. Bad entries are reported PER ENTRY and do not take the map offline. A
 *      typed pattern that is neither root-relative nor the catch-all is
 *      REFUSED rather than coerced.
 *   3. The roster FLOOR sentinel; see `evaluateAllZones`.
 *   4. The check NARRATES ITSELF on every run from `runBrandZoneDrift()`,
 *      leading with the typed zone count of each evaluated template and naming
 *      every skipped one.
 *
 * UNSKIPPABLE BY CONSTRUCTION
 *   Registered in `scripts/quality/check-drift.ts` with NO `skipFlag`, beside
 *   Design Token Drift.
 *
 * Usage:
 *   bun run scripts/drift/check-brand-zone-drift.ts [--explain] [--quiet]
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-brand-zone-drift.ts` (standalone)
 *   - `bun run quality` → `scripts/quality/check-drift.ts` (Global Drift Check gate)
 *
 * Exit codes: 0 clean, 1 findings, 2 unexpected error (including: no template
 * declares a map — a tooling failure, not a zone violation).
 */

import { join, resolve } from 'node:path'
import { loadSchemaFromFile } from '@/infrastructure/config'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { appDirOf, discoverApps } from '../lib/drift/app-discovery'
import { TEMPLATES_ROOT } from '../lib/template-root'
import { scopeNote } from '../lib/tool-output'
import {
  CATCH_ALL_PHRASE,
  governingEntry,
  matchesPattern,
  normalizePattern,
  pathSegments,
  readTypedZones,
  stripLangPrefix,
  type TypedZone,
  type TypedZoneExtraction,
  type ZoneEntry,
} from '../lib/zone-patterns'
import type { DriftOutcome } from '../lib/drift-types'

export type { TypedZoneExtraction, ZoneEntry } from '../lib/zone-patterns'
export {
  governingEntry,
  matchesPattern,
  normalizePattern,
  readTypedZones,
  stripLangPrefix,
} from '../lib/zone-patterns'

// =============================================================================
// Constants
// =============================================================================

const ROOT = resolve(import.meta.dir, '..', '..')

/** The roster: one app per `src/templates/<slug>/` holding an `app.yaml`. */
export const ZONE_APP_ROOTS: readonly string[] = [TEMPLATES_ROOT]

/**
 * The RESERVED zone name meaning "this route belongs to no zone".
 *
 * A route it governs is COVERED — it has been accounted for, and the account is
 * "deliberately outside the zone system". It carries no voice. `/404` is the
 * case it was written for: belonging to no zone, it carries no zone posture,
 * and the map has to be able to say so — otherwise the only way to cover `/404`
 * is to invent a zone for it and then argue about what that zone's register is.
 */
const NONE_ZONE = 'none'

export const FIX_COMMAND = 'bun run scripts/drift/check-brand-zone-drift.ts --explain'

/** Uncovered routes listed verbatim before the report switches to a count. */
const MAX_LISTED_ROUTES = 12

/** The scope limits echoed on EVERY run, pass or fail. */
const SCOPE_NOTES: readonly string[] = [
  'the roster is `src/templates/*` (each `app.yaml`, its `design` resolved from ' +
    '`config/design.yaml`); a template declaring no `design.zones` is SKIPPED and named above',
  'the route set is `pages[].path` ∪ `/forms/{forms[].name}` ∪ `forms[].path` ∪ ' +
    '`redirects[].from` — every form answers at its canonical `/forms/{name}`, and at its ' +
    '`path` as well when set; API routes and bucket routes are the platform’s, not the app’s',
  'routes and patterns are compared MOUNT-RELATIVE: both sides are the declared, unprefixed ' +
    'paths; an app that hard-codes a mount into a `pattern` or a `path` is comparing a served ' +
    'URL against a declared one, which this check cannot see',
  'a route’s `access` is not read',
  '`zone: "none"` is RESERVED and means “belongs to no zone”: the route counts as COVERED',
  'route PARAMETERS are matched as literal segments — `/projets/:id` is one route, not many',
  'nothing here reads `design.zones[].voice` — this check is about routes, not register',
]

// =============================================================================
// Types
// =============================================================================

export type RouteKind = 'page' | 'form' | 'redirect'

export interface DeclaredRoute {
  readonly kind: RouteKind
  /** The path exactly as authored, for the report. */
  readonly path: string
  /** `path` with any leading language segment removed. */
  readonly normalized: string
  readonly segments: readonly string[]
  readonly name?: string
}

/**
 * Tri-state route extraction. `no-routes` is a VERIFIED zero (the config loaded
 * and declares no routable surface); `unreadable` is an UNKNOWN and always fails.
 *
 * `typedZones` rides on the two READABLE variants and not on `unreadable`,
 * because it is read from the same config object: if the config did not load,
 * its zone key is unknown for the same reason its routes are, and one unknown
 * finding is enough.
 */
export type RouteExtraction =
  | {
      readonly kind: 'read'
      readonly appName: string
      readonly routes: readonly DeclaredRoute[]
      readonly languageCodes: readonly string[]
      readonly typedZones: TypedZoneExtraction
    }
  | {
      readonly kind: 'no-routes'
      readonly appName: string
      readonly languageCodes: readonly string[]
      readonly typedZones: TypedZoneExtraction
    }
  | { readonly kind: 'unreadable'; readonly reason: string }

/**
 * `entry-shape` is the PER-ENTRY refusal class: a typed pattern that is
 * neither root-relative nor the catch-all has to be refused rather than coerced, and refused WITHOUT taking the
 * rest of the map offline. Folding it into `zones-unreadable` would say
 * "assertions skipped" about a map that was in fact evaluated.
 */
export type ZoneFindingClass = 'zones-unreadable' | 'coverage' | 'liveness' | 'entry-shape'

export interface ZoneFinding {
  readonly app: string
  readonly kind: ZoneFindingClass
  readonly message: string
  readonly detail?: readonly string[]
}

/** Everything the pure evaluator needs about one app. No filesystem, no I/O. */
export interface ZoneAppInput {
  readonly app: string
  /** Repo-relative directory the app lives in. */
  readonly dir?: string
  readonly configPath?: string
  /** `undefined` when the app has no config. */
  readonly routes?: RouteExtraction
}

// =============================================================================
// Pure helpers
// =============================================================================

/**
 * Reduce `design.zones[]` to the shared pattern model, keeping the entries this
 * check can act on and REFUSING — never coercing — the ones it cannot. Pure.
 *
 * `DesignZoneSchema` constrains `pattern` to a non-empty string and nothing
 * more, so `'docs'` decodes cleanly. Normalizing it to `/docs` would let it
 * govern routes its author never named; it is returned as refused instead, and
 * the caller reports it while every other entry is still evaluated.
 */
const buildTypedZoneMap = (
  zones: readonly TypedZone[],
  codes: readonly string[]
): {
  readonly entries: readonly ZoneEntry[]
  readonly refused: readonly TypedZone[]
} => {
  const entries: ZoneEntry[] = []
  const refused: TypedZone[] = []

  for (const zone of zones) {
    const trimmed = zone.pattern.trim()
    const raw = `\`${zone.pattern}\` → ${zone.zone}`

    if (CATCH_ALL_PHRASE.test(trimmed)) {
      entries.push({ raw, catchAll: true, segments: [], zone: zone.zone })
      continue
    }
    if (!trimmed.startsWith('/')) {
      refused.push(zone)
      continue
    }
    const { pattern, segments } = normalizePattern(trimmed, codes)
    entries.push({ raw, catchAll: false, pattern, segments, zone: zone.zone })
  }

  return { entries, refused }
}

/** Render a route for the report. Pure. */
const describeRoute = (route: DeclaredRoute): string =>
  `${route.kind} \`${route.path}\`${route.name === undefined ? '' : ` (${route.name})`}`

/**
 * Evaluate one app: (a) coverage and (b) liveness, both from `design.zones[]`. Pure — every input is already extracted.
 */
export const evaluateZoneApp = (input: ZoneAppInput): readonly ZoneFinding[] => {
  const findings: ZoneFinding[] = []
  const { app, routes } = input
  const dir = appDirOf(input)

  if (routes?.kind === 'unreadable') {
    findings.push({
      app,
      kind: 'zones-unreadable',
      message: `${dir}: the config could NOT be read — this is NOT a zone violation.`,
      detail: [
        `      ${routes.reason}`,
        '',
        '      The route set AND the zone map both live in that config, so both',
        '      assertions were SKIPPED for this app — deliberately, because an unknown',
        '      config must never be read as "declares no routes" or "declares no zones".',
        '      Fix the config (`bun run typecheck` usually names the same problem) and',
        '      re-run.',
      ],
    })
  }

  if (routes === undefined || routes.kind === 'unreadable') return findings

  const codes = routes.languageCodes
  const declared = routes.kind === 'read' ? routes.routes : []

  // ── The map (a) and (b) read ───────────────────────────────────────────────
  if (routes.typedZones.kind === 'malformed') {
    findings.push({
      app,
      kind: 'zones-unreadable',
      message:
        `${dir}: \`design.zones\` is MALFORMED, so coverage and liveness were SKIPPED ` +
        `for this app.`,
      detail: [
        `      ${routes.typedZones.reason}`,
        '',
        `      ${declared.length} declared route(s) went unchecked. A map nothing can read is`,
        '      not a map that passes; it is a map that was never consulted.',
      ],
    })
    return findings
  }

  const { entries, refused } = buildTypedZoneMap(
    routes.typedZones.kind === 'declared' ? routes.typedZones.zones : [],
    codes
  )

  for (const bad of refused) {
    findings.push({
      app,
      kind: 'entry-shape',
      message:
        `${dir}: \`design.zones\` pattern ${JSON.stringify(bad.pattern)} is neither a ` +
        `root-relative path nor the literal catch-all \`everything else\`.`,
      detail: [
        `      zone: ${bad.zone}`,
        '',
        '      `DesignZoneSchema` constrains `pattern` to a non-empty string, so this decoded',
        '      cleanly. It is REFUSED rather than normalized: reading `"docs"` as `/docs`',
        '      would let it govern routes its author never named. Whatever it was meant to',
        '      govern surfaces below as a coverage finding.',
      ],
    })
  }

  // A template with no map is SKIPPED LOUDLY by the caller (named in the scope
  // line), not reported: zones are an opt-in. A map that WAS declared but whose
  // entries were all refused is not a skip — it is a map nothing could read.
  if (entries.length === 0) {
    if (refused.length > 0 && declared.length > 0) {
      findings.push({
        app,
        kind: 'zones-unreadable',
        message:
          `${dir}: every \`design.zones\` entry was REFUSED, so coverage and liveness ` +
          `were SKIPPED for this app.`,
        detail: [`      ${declared.length} declared route(s) went unchecked.`],
      })
    }
    return findings
  }

  // ── (a) Coverage ───────────────────────────────────────────────────────────
  const uncovered = declared.filter(
    (route) => governingEntry({ entries }, route.segments, codes) === undefined
  )

  if (uncovered.length > 0) {
    findings.push({
      app,
      kind: 'coverage',
      message: `${dir}: ${uncovered.length} declared route(s) match NO \`design.zones\` pattern.`,
      detail: [
        ...uncovered.slice(0, MAX_LISTED_ROUTES).map((r) => `      ${describeRoute(r)}`),
        ...(uncovered.length > MAX_LISTED_ROUTES
          ? [`      … and ${uncovered.length - MAX_LISTED_ROUTES} more`]
          : []),
        '',
        '      A route in no zone has no declared posture, so',
        '      every judgement about how it should look is made from scratch by whoever',
        '      touches it next. Three fixes: extend a pattern, add a catch-all entry',
        `      ({ pattern: 'everything else', zone: … }), or — when the route really does`,
        `      sit outside the zone system, as \`/404\` does — govern it with`,
        `      \`zone: '${NONE_ZONE}'\`, the reserved name that counts as covered.`,
        '',
        '      Note: form routes count — `/forms/{name}` always, and `forms[].path` when',
        '      set — so a public CTA may be declared by a FORM and by no page.',
      ],
    })
  }

  // ── (b) Liveness ───────────────────────────────────────────────────────────
  for (const entry of entries) {
    if (declared.some((r) => matchesPattern(entry, r.segments, codes))) continue
    findings.push({
      app,
      kind: 'liveness',
      message:
        `${dir}: \`design.zones\` entry ${JSON.stringify(entry.raw.trim())} matches NO ` +
        `declared route.`,
      detail: [
        `      normalized pattern: ${entry.pattern ?? '(catch-all)'}`,
        '',
        '      The route was renamed or deleted and the map was not. A dead zone entry is',
        '      how a map keeps looking maintained while describing a site that no longer',
        '      exists — a map once claimed `/rendez-vous` after the route became',
        '      `/rendez-vous/:id`.',
        '',
        '      Matching strips a leading `/{lang}` from both sides and treats a pattern as',
        '      a segment-wise PREFIX, so this is not a near-miss: nothing is under it.',
      ],
    })
  }

  return findings
}

/**
 * Every app's findings, in roster order, plus the roster FLOOR sentinel. Pure
 * apart from the throw. `runOne` in `check-drift.ts` turns a throw into a loud
 * failed result, which is the correct outcome: it does not describe a brand
 * violation, it describes this check having stopped checking.
 *
 * THE ROSTER FLOOR. At least one template must declare a zone map. A template
 * without one is a loud skip (zones are opt-in); NO template declaring one —
 * including an empty roster — means this reader is reading the wrong key or the
 * wrong directory, and every assertion would be green having evaluated nothing.
 */
/** The roster floor: at least this many templates declare a `design.zones` map. */
export const MIN_APPS_WITH_ZONES = 1

/** Does this app carry a readable, non-empty zone map? Pure. */
export const declaresZoneMap = (input: ZoneAppInput): boolean => {
  const { routes } = input
  if (routes === undefined || routes.kind === 'unreadable') return false
  return routes.typedZones.kind === 'declared' && routes.typedZones.zones.length > 0
}

/** Is this app a loud skip — a readable config with NO `design.zones` key? Pure. */
export const isSkippedApp = (input: ZoneAppInput): boolean => {
  const { routes } = input
  return routes !== undefined && routes.kind !== 'unreadable' && routes.typedZones.kind === 'absent'
}

export const evaluateAllZones = (inputs: readonly ZoneAppInput[]): readonly ZoneFinding[] => {
  const findings: ZoneFinding[] = []
  const mapped = inputs.filter((input) => declaresZoneMap(input)).length

  for (const input of inputs) findings.push(...evaluateZoneApp(input))

  if (mapped < MIN_APPS_WITH_ZONES) {
    throw new Error(
      `${inputs.length} template app(s) were discovered, and ${mapped} declare a ` +
        `\`design.zones\` map — the floor is ${MIN_APPS_WITH_ZONES}. That is the shape of a reader pointed at the wrong ` +
        `key, not of an authoring mistake: coverage and liveness would both report green ` +
        `having evaluated nothing. Check that \`design.zones\` still exists in ` +
        `DesignSchema and that readTypedZones still finds it.`
    )
  }

  return findings
}

/** Render the failure report. Consumed verbatim by `check-drift.ts`. Pure. */
export const formatZoneReport = (findings: readonly ZoneFinding[]): string => {
  if (findings.length === 0) {
    return 'Every zone map describes the routes its app actually declares (no drift).'
  }

  const byClass = new Map<ZoneFindingClass, ZoneFinding[]>()
  for (const finding of findings) {
    const list = byClass.get(finding.kind) ?? []
    list.push(finding)
    byClass.set(finding.kind, list)
  }

  const order: readonly ZoneFindingClass[] = [
    'zones-unreadable',
    'coverage',
    'liveness',
    'entry-shape',
  ]
  const labels: Record<ZoneFindingClass, string> = {
    'zones-unreadable': 'UNREADABLE (assertions were SKIPPED, not passed)',
    coverage: 'COVERAGE (a declared route belongs to no zone)',
    liveness: 'LIVENESS (a zone entry describes a route that does not exist)',
    'entry-shape': 'ENTRY SHAPE (a `design.zones` entry could not be read)',
  }

  const lines: string[] = [
    `Brand zone drift: ${findings.length} finding(s) across ${byClass.size} class(es).`,
    '',
    'The map: the `design.zones[]` key of each app’s config — the only spelling of it. The',
    'routes: that app’s `pages[].path` ∪ `/forms/{forms[].name}` ∪ `forms[].path` ∪',
    '`redirects[].from`.',
    '',
  ]

  for (const kind of order) {
    const group = byClass.get(kind)
    if (group === undefined) continue
    lines.push(`  ${labels[kind]}`)
    for (const finding of group) {
      lines.push(`    ${finding.message}`)
      if (finding.detail !== undefined) lines.push(...finding.detail)
      lines.push('')
    }
  }

  lines.push('  Inspect every input this check read:', `    ${FIX_COMMAND}`)
  return lines.join('\n').trimEnd()
}

// =============================================================================
// Filesystem shell
// =============================================================================

/** Declared language codes, deduplicated. Pure. */
const readLanguageCodes = (config: Record<string, unknown>): readonly string[] => {
  const { languages } = config
  if (languages === null || typeof languages !== 'object') return []
  const record = languages as Record<string, unknown>
  const codes = new Set<string>()
  const fallback = record['default']
  if (typeof fallback === 'string') codes.add(fallback)
  const { supported } = record
  if (Array.isArray(supported)) {
    for (const entry of supported) {
      if (entry !== null && typeof entry === 'object') {
        const { code } = entry as Record<string, unknown>
        if (typeof code === 'string') codes.add(code)
      }
    }
  }
  return [...codes]
}

/** The prefix every form is served under, whatever its `path` says. */
const FORM_CANONICAL_PREFIX = '/forms/'

/**
 * Enumerate an app config's declared routes. Pure.
 *
 * The route set is `pages[].path` ∪ `/forms/{forms[].name}` ∪ `forms[].path` ∪
 * `redirects[].from`. A form's canonical `/forms/{name}` is ALWAYS served; its
 * custom `path` is optional and served as well when set. Returns `'bad'` when a
 * collection is present but is not an array of objects.
 */
export const collectDeclaredRoutes = (
  record: Readonly<Record<string, unknown>>,
  codes: readonly string[]
): readonly DeclaredRoute[] | 'bad' => {
  const routes: DeclaredRoute[] = []

  const push = (kind: RouteKind, path: string, name: string | undefined): void => {
    const normalized = stripLangPrefix(path, codes)
    routes.push({ kind, path, normalized, segments: pathSegments(normalized), name })
  }

  const collect = (
    field: 'pages' | 'forms' | 'redirects',
    kind: RouteKind,
    pathKey: 'path' | 'from'
  ): 'ok' | 'bad' => {
    const value = record[field]
    if (value === undefined) return 'ok'
    if (!Array.isArray(value)) return 'bad'
    for (const raw of value) {
      if (raw === null || typeof raw !== 'object') return 'bad'
      const entry = raw as Record<string, unknown>
      const name = typeof entry['name'] === 'string' ? entry['name'] : undefined
      // Every form answers at `/forms/{name}`, whatever else is configured.
      if (kind === 'form' && name !== undefined && name !== '') {
        push(kind, `${FORM_CANONICAL_PREFIX}${name}`, name)
      }
      // `forms[].path` is OPTIONAL — served IN ADDITION to the canonical route.
      const path = entry[pathKey]
      if (typeof path !== 'string' || path === '') continue
      push(kind, path, name)
    }
    return 'ok'
  }

  const results = [
    collect('pages', 'page', 'path'),
    collect('forms', 'form', 'path'),
    collect('redirects', 'redirect', 'from'),
  ]
  return results.includes('bad') ? 'bad' : routes
}

/**
 * Load one app's resolved config and enumerate its declared routes — plus the
 * typed `design.zones[]` map, read off the same object, which is the map the
 * assertions evaluate.
 *
 * Tri-state by construction, with the same PLAUSIBILITY SENTINEL as
 * `loadDesignExtraction` (`name` is a non-empty string): a stub or partially
 * resolved module must become `unreadable`, never "an app with no routes".
 */
export const loadRouteExtraction = async (configPath: string): Promise<RouteExtraction> => {
  let config: unknown
  try {
    config = await loadSchemaFromFile(join(ROOT, configPath))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { kind: 'unreadable', reason: `${configPath} failed to load: ${message}` }
  }

  if (config === null || typeof config !== 'object') {
    return { kind: 'unreadable', reason: `${configPath} did not resolve to an object.` }
  }
  const record = config as Record<string, unknown>

  const { name } = record
  if (typeof name !== 'string' || name.length === 0) {
    return {
      kind: 'unreadable',
      reason:
        `${configPath} loaded but has no non-empty \`name\` — it is a stub or only ` +
        `partially resolved, so its route set cannot be trusted to be complete.`,
    }
  }

  const codes = readLanguageCodes(record)
  const routes = collectDeclaredRoutes(record, codes)
  if (routes === 'bad') {
    return {
      kind: 'unreadable',
      reason: `${configPath}: \`pages\`/\`forms\`/\`redirects\` is not an array of objects.`,
    }
  }

  const typedZones = readTypedZones(record)

  if (routes.length === 0) {
    return { kind: 'no-routes', appName: name, languageCodes: codes, typedZones }
  }
  return { kind: 'read', appName: name, routes, languageCodes: codes, typedZones }
}

/** Read every template's config from disk. */
const collectZoneInventory = async (): Promise<readonly ZoneAppInput[]> => {
  const discovered = await discoverApps(ZONE_APP_ROOTS)
  const inputs: ZoneAppInput[] = []
  for (const app of discovered) {
    const routes =
      app.configPath === undefined ? undefined : await loadRouteExtraction(app.configPath)
    inputs.push({ ...app, routes })
  }
  return inputs
}

/**
 * One-line-per-app summary for the always-printed scope line.
 *
 * LEADS WITH THE TYPED COUNT, because that is the map the two assertions
 * evaluated. `design.zones absent` printed beside a route count is the shape of
 * the vacuous pass this check exists to make impossible.
 */
const summarizeZoneApp = (input: ZoneAppInput): string => {
  const { routes } = input
  const routeCount =
    routes === undefined
      ? 'no config'
      : routes.kind === 'read'
        ? `${routes.routes.length} route(s)`
        : routes.kind === 'no-routes'
          ? '0 routes (verified)'
          : 'UNREADABLE'
  const typedCount =
    routes === undefined || routes.kind === 'unreadable'
      ? 'design.zones unknown'
      : routes.typedZones.kind === 'declared'
        ? `${routes.typedZones.zones.length} typed zone(s) EVALUATED`
        : `design.zones ${routes.typedZones.kind}`
  return `${input.app} (${typedCount}, ${routeCount})`
}

/**
 * Run the brand-zone drift check and return a structured outcome.
 * Consumed by the `check-drift.ts` orchestrator.
 */
export const runBrandZoneDrift = async (): Promise<DriftOutcome> => {
  const inputs = await collectZoneInventory()
  const findings = evaluateAllZones(inputs)

  // Announce scope on EVERY run, pass or fail, FROM HERE — the orchestrator only
  // surfaces `report` on failure and never executes the CLI shim below, so
  // narrating from `main()` would make a green run silent about what was (and
  // was not) evaluated.
  const evaluated = inputs.filter((input) => !isSkippedApp(input))
  const skipped = inputs.filter(isSkippedApp).map((input) => input.app)
  const roster = evaluated.length === 0 ? 'none' : evaluated.map(summarizeZoneApp).join(', ')
  scopeNote(
    'brand-zone-drift',
    `  Brand Zone Drift scope — evaluated ${evaluated.length} of ${inputs.length} template(s): ` +
      `${roster}; SKIPPED (no design.zones): ${skipped.length === 0 ? 'none' : skipped.join(', ')}; ` +
      `not covered: ${SCOPE_NOTES.join('; ')}.`
  )

  return { ok: findings.length === 0, report: formatZoneReport(findings) }
}

/** Print every input the check read — the `FIX_COMMAND` diagnostic. */
const explain = async (): Promise<void> => {
  const inputs = await collectZoneInventory()

  console.log('Brand Zone Drift — inputs read')
  console.log('')
  console.log(`Reserved zone name: ${NONE_ZONE} (covered, no voice)`)
  console.log('')

  for (const input of inputs) {
    console.log(`App: ${input.app}`)
    console.log(`  config:   ${input.configPath ?? '(none)'}`)

    const { routes } = input
    const codes = routes !== undefined && routes.kind !== 'unreadable' ? routes.languageCodes : []
    console.log(`  languages: ${codes.length === 0 ? '(none)' : codes.join(', ')}`)

    if (routes === undefined || routes.kind === 'unreadable') {
      console.log('  design.zones: (config unreadable)')
      if (routes !== undefined) console.log(`  routes:   UNREADABLE — ${routes.reason}`)
      console.log('')
      continue
    }

    const built =
      routes.typedZones.kind === 'declared'
        ? buildTypedZoneMap(routes.typedZones.zones, codes)
        : { entries: [] as readonly ZoneEntry[], refused: [] as readonly TypedZone[] }

    if (routes.typedZones.kind === 'declared') {
      console.log(`  design.zones (${built.entries.length}) — THE MAP, AND THE ONLY ONE:`)
      for (const entry of built.entries) {
        const shown = entry.catchAll ? '(catch-all)' : (entry.pattern ?? '')
        console.log(`    ${shown.padEnd(28)} → ${entry.zone}`)
      }
      for (const bad of built.refused) {
        console.log(`    ${'REFUSED'.padEnd(28)} ← ${JSON.stringify(bad.pattern)} → ${bad.zone}`)
      }
    } else {
      console.log(`  design.zones: ${routes.typedZones.kind.toUpperCase()}`)
    }

    if (routes.kind === 'read') {
      console.log(`  routes (${routes.routes.length}) → governing zone:`)
      for (const route of routes.routes) {
        const entry = governingEntry({ entries: built.entries }, route.segments, codes)
        const zone = entry === undefined ? '← NO ZONE' : entry.zone
        console.log(`    ${route.kind.padEnd(9)} ${route.path.padEnd(34)} ${zone}`)
      }
    } else {
      console.log('  routes:   0 (VERIFIED zero, not an unknown)')
    }
    console.log('')
  }

  scopeNote('brand-zone-drift', 'Not covered:')
  for (const note of SCOPE_NOTES) console.log(`  - ${note}`)
}

const main = async (): Promise<void> => {
  if (process.argv.includes('--explain')) {
    await explain()
    return
  }

  const quiet = process.argv.includes('--quiet')
  const outcome = await runBrandZoneDrift()

  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  if (!quiet) console.log(outcome.report)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-brand-zone-drift failed: ${message}`)
    process.exit(2)
  })
}
