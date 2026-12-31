/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * From decoded scenarios to an ordered list of work: the viewport table, and the
 * expansion of one host × dataset into setup runs and matrix cells.
 *
 * ## The unit of work is a CELL, not a shot
 *
 * A scenario's steps are replayed once per (viewport, scheme) cell in a FRESH
 * browser context, and that replay takes every shot the cell owns, in order.
 * Shooting one state per context would replay the whole walk for each state;
 * sharing one context across cells would let a dark run inherit a light run's
 * storage. So a {@link CellJob} carries the full step list plus the shots it is
 * responsible for, and a shot outside the cell is walked past, not taken.
 *
 * ## Which cells a shot belongs to
 *
 * - no `only`, no `fault` → the scenario's matrix (or the file's);
 * - a `fault` → the FAULT matrix (desktop light unless the scenario, the file
 *   or `--fault-matrix` says otherwise): pages × sources is a property of the
 *   console, and repeating it six times buys nothing;
 * - an `only` → the scenario's matrix intersected with it, fault or not, which
 *   is how a fault shot opts into a second viewport (a 429 notice that wraps);
 * - then the command line's `--viewports` / `--schemes` narrow everything.
 *
 * `setup` is emitted ONCE per host × dataset, before the first cell of its
 * scenario: it is where mutations live, and a mutation replayed per cell would
 * make cell six a different app from cell one.
 *
 * Pure. Ids are deterministic: `<host>/<dataset>/<surface>/<scenario>[/<item>]/
 * <state>/<viewport>-<scheme>`, and two jobs on one id is an error, never a
 * silent overwrite.
 */

import { kebabSegment } from '../capture-file-names'
import { presetIntercept } from './fault-presets'
import {
  DATASETS,
  faultKindOf,
  SCHEMES,
  VIEWPORT_NAMES,
  type Dataset,
  type FaultKind,
  type ForEach,
  type RouteKind,
  type Matrix,
  type Scenario,
  type ScenarioFile,
  type Scheme,
  type SharedGroup,
  type ShotStep,
  type Step,
  type ViewportName,
} from './scenario-schema'

export interface ViewportSpec {
  readonly name: ViewportName
  readonly width: number
  readonly height: number
  readonly dpr: number
  readonly isMobile: boolean
  readonly hasTouch: boolean
}

/** The three viewports. Desktop at DPR 2 is the reading copy; the others are layout checks. */
export const VIEWPORTS: Readonly<Record<ViewportName, ViewportSpec>> = {
  desktop: { name: 'desktop', width: 1440, height: 900, dpr: 2, isMobile: false, hasTouch: false },
  tablet: { name: 'tablet', width: 1024, height: 768, dpr: 1, isMobile: false, hasTouch: false },
  mobile: { name: 'mobile', width: 390, height: 844, dpr: 1, isMobile: true, hasTouch: true },
}

/** Fault shots, unless told otherwise: one cell. */
export const DEFAULT_FAULT_MATRIX: Matrix = { viewports: ['desktop'], schemes: ['light'] }

export type Surface = 'app' | 'console' | 'auth'

/** Which file a scenario came from: a host's own pages, or the shared console file. */
export type ScenarioSourceKind = 'app' | 'console'

export interface HostScenarios {
  readonly kind: ScenarioSourceKind
  readonly file: ScenarioFile
}

/** One thing a `forEach` scenario is replayed over. */
export interface ForEachItem {
  /** The path segment the item's captures live under. */
  readonly slug: string
  /** The route opened before the scenario's own steps. */
  readonly path: string
  /** A `consoleRoutes` item: which part of the walk it belongs to (absent = static). */
  readonly routeKind?: RouteKind
  /** The status the item's own `goto` expects (the console's `/404` page answers 404). */
  readonly expectStatus?: number
  /** A `consoleSources` item: the source the fault presets break. */
  readonly source?: {
    readonly endpoint: string
    readonly glob: string
    readonly components: readonly string[]
    readonly rowsKey?: string
  }
}

export interface ShotJob {
  readonly id: string
  readonly host: string
  readonly dataset: Dataset
  readonly surface: Surface
  readonly scenario: string
  readonly item?: string
  /** The route the shot was taken on, unprefixed (the runner applies the mount). */
  readonly route: string
  readonly state: string
  readonly viewport: ViewportName
  readonly scheme: Scheme
  readonly role: string
  readonly mode: ShotStep['mode']
  readonly crop?: ShotStep['crop']
  readonly mask?: readonly string[]
  readonly fault?: string
  readonly faultKind?: FaultKind
  readonly shared?: SharedGroup
  /** The source a `consoleSources` fault shot broke. */
  readonly source?: { readonly endpoint: string; readonly components: readonly string[] }
}

export interface CellJob {
  readonly kind: 'cell'
  readonly host: string
  readonly dataset: Dataset
  readonly surface: Surface
  readonly scenario: string
  readonly item?: string
  readonly viewport: ViewportSpec
  readonly dpr: number
  readonly scheme: Scheme
  readonly role: string
  readonly locale?: string
  readonly storage?: Readonly<Record<string, string>>
  /** Every step, the implicit `goto` of a forEach item first. */
  readonly steps: readonly Step[]
  /** The shots THIS cell takes, keyed by state. */
  readonly shots: readonly ShotJob[]
}

export interface SetupJob {
  readonly kind: 'setup'
  readonly host: string
  readonly dataset: Dataset
  readonly scenario: string
  readonly role: string
  readonly steps: readonly Step[]
}

export type WorkUnit = SetupJob | CellJob

export interface ExpandInput {
  readonly host: string
  readonly dataset: Dataset
  readonly sources: readonly HostScenarios[]
  /** Resolved per host; a forEach whose list is absent is skipped, loudly. */
  readonly items: Partial<Readonly<Record<ForEach, readonly ForEachItem[]>>>
  readonly narrow?: {
    readonly viewports?: readonly ViewportName[]
    readonly schemes?: readonly Scheme[]
  }
  /** `--only`: id globs. `*` stays inside one segment, `**` crosses them. */
  readonly only?: readonly string[]
  /** `--fault-matrix`: fault shots take the full matrix. */
  readonly faultMatrixAll?: boolean
  /** `--dpr`: one device scale for every viewport. */
  readonly dpr?: number
}

export interface Expansion {
  readonly units: readonly WorkUnit[]
  readonly skipped: readonly { readonly scenario: string; readonly reason: string }[]
}

/** `/` → `home`; `/blog/:slug` → `blog-slug`. */
export const itemSlugOf = (path: string): string => kebabSegment(path) || 'home'

/** An `--only` glob as a regex over a job id. */
export const globToRegExp = (glob: string): RegExp =>
  new RegExp(
    `^${glob
      .split('**')
      .map((part) =>
        part
          .split('*')
          .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
          .join('[^/]*')
      )
      .join('.*')}$`
  )

export const surfaceOf = (kind: ScenarioSourceKind, role: string): Surface =>
  kind === 'app' ? 'app' : role === 'anonymous' ? 'auth' : 'console'

type Cell = readonly [ViewportName, Scheme]

const cellsOf = (m: Matrix): readonly Cell[] =>
  VIEWPORT_NAMES.filter((v) => m.viewports.includes(v)).flatMap((v) =>
    SCHEMES.filter((s) => m.schemes.includes(s)).map((s) => [v, s] as const)
  )

const intersect = (a: Matrix, b: Partial<Matrix> | undefined): Matrix => ({
  viewports: a.viewports.filter((v) => b?.viewports === undefined || b.viewports.includes(v)),
  schemes: a.schemes.filter((s) => b?.schemes === undefined || b.schemes.includes(s)),
})

const shotMatrix = (
  shot: ShotStep,
  scenario: Scenario,
  file: ScenarioFile,
  input: ExpandInput
): Matrix => {
  const base = scenario.matrix ?? file.matrix
  const chosen =
    shot.only !== undefined
      ? intersect(base, shot.only)
      : shot.fault !== undefined && input.faultMatrixAll !== true
        ? (scenario.faultMatrix ?? file.faultMatrix ?? DEFAULT_FAULT_MATRIX)
        : base
  return intersect(chosen, input.narrow)
}

/** The route each shot is taken on: the last `goto` before it, else the item's path. */
const routesOfShots = (steps: readonly Step[], fallback: string): ReadonlyMap<string, string> => {
  const routes = new Map<string, string>()
  let current = fallback
  for (const step of steps) {
    if (step.kind === 'goto') current = step.path
    if (step.kind === 'shot') routes.set(step.state, current)
  }
  return routes
}

const expandScenario = (
  scenario: Scenario,
  source: HostScenarios,
  input: ExpandInput,
  item: ForEachItem | undefined,
  pre: readonly Step[] = []
): readonly CellJob[] => {
  const surface = surfaceOf(source.kind, scenario.as)
  // `repeatSideEffects: true` replays the setup in every cell, before its steps,
  // instead of once per host × dataset.
  const steps: readonly Step[] = [
    ...(scenario.repeatSideEffects === true ? scenario.setup : []),
    ...pre,
    ...(item === undefined
      ? []
      : [
          {
            kind: 'goto' as const,
            path: item.path,
            ...(item.expectStatus === undefined ? {} : { expectStatus: item.expectStatus }),
          },
        ]),
    ...scenario.steps,
  ]
  const routes = routesOfShots(steps, item?.path ?? '')
  const shots = steps.filter((s): s is ShotStep => s.kind === 'shot')
  const byCell = new Map<string, ShotJob[]>()
  for (const shot of shots) {
    for (const [viewport, scheme] of cellsOf(shotMatrix(shot, scenario, source.file, input))) {
      const id = [
        input.host,
        input.dataset,
        surface,
        scenario.id,
        ...(item === undefined ? [] : [item.slug]),
        shot.state,
        `${viewport}-${scheme}`,
      ].join('/')
      if (input.only !== undefined && !input.only.some((g) => globToRegExp(g).test(id))) continue
      const job: ShotJob = {
        id,
        host: input.host,
        dataset: input.dataset,
        surface,
        scenario: scenario.id,
        ...(item === undefined ? {} : { item: item.slug }),
        route: routes.get(shot.state) ?? '',
        state: shot.state,
        viewport,
        scheme,
        role: scenario.as,
        mode: shot.mode,
        ...(shot.crop === undefined ? {} : { crop: shot.crop }),
        ...(shot.mask === undefined ? {} : { mask: shot.mask }),
        ...(shot.fault === undefined
          ? {}
          : { fault: shot.fault, faultKind: faultKindOf(shot.fault) }),
        ...(scenario.shared === undefined ? {} : { shared: scenario.shared }),
        ...(item?.source === undefined || shot.fault === undefined
          ? {}
          : { source: { endpoint: item.source.endpoint, components: item.source.components } }),
      }
      const key = `${viewport}-${scheme}`
      byCell.set(key, [...(byCell.get(key) ?? []), job])
    }
  }
  return cellsOf({ viewports: VIEWPORT_NAMES, schemes: SCHEMES }).flatMap(([viewport, scheme]) => {
    const cellShots = byCell.get(`${viewport}-${scheme}`)
    if (cellShots === undefined) return []
    const spec = VIEWPORTS[viewport]
    return [
      {
        kind: 'cell' as const,
        host: input.host,
        dataset: input.dataset,
        surface,
        scenario: scenario.id,
        ...(item === undefined ? {} : { item: item.slug }),
        viewport: spec,
        dpr: input.dpr ?? spec.dpr,
        scheme,
        role: scenario.as,
        ...(scenario.context?.locale === undefined ? {} : { locale: scenario.context.locale }),
        ...(scenario.context?.storage === undefined ? {} : { storage: scenario.context.storage }),
        steps,
        shots: cellShots,
      },
    ]
  })
}

/**
 * One item of a scenario. A `consoleSources` template with `faults` becomes one
 * scenario per preset: the preset's intercept installed BEFORE the item's
 * navigation, every shot named after the preset and carrying it as its fault.
 */
const expandItem = (
  scenario: Scenario,
  source: HostScenarios,
  input: ExpandInput,
  item: ForEachItem | undefined
): readonly CellJob[] => {
  if (scenario.faults === undefined || item?.source === undefined)
    return expandScenario(scenario, source, input, item)
  const { glob, rowsKey } = item.source
  const shotCount = scenario.steps.filter((s) => s.kind === 'shot').length
  return scenario.faults.flatMap((preset) =>
    expandScenario(
      {
        ...scenario,
        steps: scenario.steps.map((step) =>
          step.kind === 'shot'
            ? {
                ...step,
                state: shotCount === 1 ? preset : `${step.state}-${preset}`,
                fault: preset,
              }
            : step
        ),
      },
      source,
      input,
      item,
      [presetIntercept(preset, glob, rowsKey)]
    )
  )
}

/**
 * The order scenarios run in: the console's `before-app` scenarios (the
 * default — the quiet console pass precedes the host's live acts), then the
 * host's app scenarios, then the console's `after-app` ones; file order inside
 * each phase. Pure.
 */
export const orderedScenarios = (
  sources: readonly HostScenarios[]
): readonly { readonly source: HostScenarios; readonly scenario: Scenario }[] => {
  const all = sources.flatMap((source) =>
    source.file.scenarios.map((scenario) => ({ source, scenario }))
  )
  const phaseOf = (e: (typeof all)[number]): number =>
    e.source.kind === 'app' ? 1 : e.scenario.phase === 'after-app' ? 2 : 0
  return [0, 1, 2].flatMap((phase) => all.filter((e) => phaseOf(e) === phase))
}

/** Expand one host × dataset into its ordered work. Throws on an id collision. */
export const expandHost = (input: ExpandInput): Expansion => {
  if (!DATASETS.includes(input.dataset)) throw new Error(`unknown dataset ${input.dataset}`)
  const units: WorkUnit[] = []
  const skipped: { scenario: string; reason: string }[] = []
  for (const { source, scenario } of orderedScenarios(input.sources)) {
    {
      if (scenario.datasets !== undefined && !scenario.datasets.includes(input.dataset)) continue
      let items: readonly (ForEachItem | undefined)[] = [undefined]
      if (scenario.forEach !== undefined) {
        const all = input.items[scenario.forEach]
        const include = scenario.routesInclude
        const list =
          all === undefined || scenario.forEach !== 'consoleRoutes' || include === undefined
            ? all
            : all.filter((item) => include.includes(item.routeKind ?? 'static'))
        if (list === undefined) {
          skipped.push({
            scenario: scenario.id,
            reason: `forEach ${scenario.forEach} is not resolved for ${input.host}`,
          })
          continue
        }
        const slugs = list.map((i) => i.slug)
        const clash = slugs.find((s, i) => slugs.indexOf(s) !== i)
        if (clash !== undefined)
          throw new Error(
            `${scenario.id}: two ${scenario.forEach} items share the slug \`${clash}\``
          )
        items = list
      }
      const cells = items.flatMap((item) => expandItem(scenario, source, input, item))
      if (cells.length === 0) continue
      if (scenario.setup.length > 0 && scenario.repeatSideEffects !== true)
        units.push({
          kind: 'setup',
          host: input.host,
          dataset: input.dataset,
          scenario: scenario.id,
          role: scenario.as,
          steps: scenario.setup,
        })
      units.push(...cells)
    }
  }
  const ids = units.flatMap((u) => (u.kind === 'cell' ? u.shots.map((s) => s.id) : []))
  const dup = ids.find((id, i) => ids.indexOf(id) !== i)
  if (dup !== undefined) throw new Error(`two shots resolve to the same id ${dup}`)
  return { units, skipped }
}

/** Every shot of an expansion, in work order. */
export const shotsOf = (expansion: Expansion): readonly ShotJob[] =>
  expansion.units.flatMap((u) => (u.kind === 'cell' ? u.shots : []))

/**
 * Keep only the shots `keep` accepts. A cell left with no shot is dropped, and
 * a setup left with no cell of its scenario after it is dropped too — a
 * mutation nothing photographs is a mutation for nothing.
 */
export const keepShots = (expansion: Expansion, keep: (job: ShotJob) => boolean): Expansion => {
  const cells = expansion.units.flatMap((u): WorkUnit[] => {
    if (u.kind === 'setup') return [u]
    const shots = u.shots.filter(keep)
    return shots.length === 0 ? [] : [{ ...u, shots }]
  })
  const photographed = new Set(cells.flatMap((u) => (u.kind === 'cell' ? [u.scenario] : [])))
  return {
    ...expansion,
    units: cells.filter((u) => u.kind === 'cell' || photographed.has(u.scenario)),
  }
}

/** `--faults`: `all` keeps every shot, `none` drops fault shots, a list keeps those faults. */
export const faultFilter =
  (faults: 'all' | 'none' | readonly string[]) =>
  (job: ShotJob): boolean =>
    job.fault === undefined || faults === 'all' || (faults !== 'none' && faults.includes(job.fault))

/**
 * The part of a `consoleRoutes` walk an item slug belongs to. Pure.
 *
 * A record left by a deleted per-type UI-kit page
 * (`design-system-ui-kit-<type>`) reads as `static`, so a scenario that
 * includes only `components` reports it as orphaned rather than as still
 * planned.
 */
export const routeKindOfSlug = (slug: string): RouteKind =>
  slug.startsWith('design-system-components-') ? 'components' : 'static'

/**
 * The roles a host × dataset signs in before its first shot, each once. The
 * live-catalogue read and the source pre-pass need an admin session of their
 * own, so `needsAdmin` adds one even when `--only` left no admin scenario.
 */
export const rolesToSignIn = (input: {
  readonly unitRoles: readonly string[]
  readonly exploreRoles: readonly string[]
  readonly needsAdmin: boolean
}): readonly string[] => [
  ...new Set([...input.unitRoles, ...input.exploreRoles, ...(input.needsAdmin ? ['admin'] : [])]),
]
