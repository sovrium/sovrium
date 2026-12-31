#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Kit Stamp Drift — the console's dogfooding claim, checked statically.
 *
 * The Design System pages (`src/admin/config/pages/design-system/*.page.json`)
 * and the `console-page-header` template
 * (`src/admin/config/components/console-page-header.ts`) stamp
 * `data-design-kit-type="<type>"` on a real instance of that component type.
 * The sidecars hold it as a literal prop. The section that documents the
 * component kit is BUILT from the kit, and the stamps are that sentence made
 * mechanical: each one asserts "this element is an instance of this catalogued
 * type".
 *
 * WHO READS THE STAMPS
 * ----------------------------------------------------------------------
 *
 * The stamps are not markers kept alive only to feed this gate. They have two
 * consumers in `specs/admin/console/design-system/console.spec.ts`:
 *
 *   - `ADMIN-DESIGN-SYSTEM-003` counts `[data-design-kit-type]` on the UI kit as
 *     its explicit ANTI-VACUITY control — "the UI kit drew no component at all,
 *     so every no-edit-affordance count above is vacuous". Presence only.
 *   - `ADMIN-DESIGN-SYSTEM-118` locates `[data-design-kit-type="card"]` BY NAME,
 *     in both its `@spec` and its `@regression` step, to read the scene's card
 *     backgrounds in each scheme.
 *
 * So the stamps carry two specs' load-bearing locators.
 *
 * WHAT IT ASSERTS
 * ------------------------------------------
 * ONE assertion:
 *
 *   **Every `data-design-kit-type` names a catalogued component type.** The
 *   registry is `CATALOG_COMPONENT_CATEGORIES` / `catalogedTypesOf`. A change
 *   that renames a type can leave stamps naming the old one, and nothing else
 *   in the repo reports it: the stamp is a string prop in a JSON sidecar or a
 *   template's `props`, so every name here is a plain string to tsc and to
 *   eslint. `-118` would eventually redden on `card` alone, mounted, at E2E
 *   cost; the other names have no runtime consumer at all and would rot in
 *   silence.
 *
 * A stale stamp breaks no link and serves no 404; it is a documentation lie on
 * the one surface whose whole job is to document the catalogue, plus a silent
 * locator rot for `-118`.
 *
 * WHAT IT DELIBERATELY DOES NOT ASSERT
 * ------------------------------------
 *   - **That a stamped element actually RENDERS.** A stamp behind a
 *     `visibility` gate, or inside a `dataSource` that returns no rows, is in
 *     the declaration and absent from the page. Only a runtime spec sees that.
 *   - **That any particular page carries stamps.** Floored, not asserted per
 *     page — see `MIN_STAMPED_PAGES`. Which pages document the kit is a design
 *     decision, not a gate's.
 *   - **That every catalogued type is stamped somewhere.** The kit draws one
 *     composed scene plus per-type pages; a type that cannot appear in a screen
 *     at rest — a dialog, a drawer — is legitimately unstamped. Coverage of the
 *     catalogue belongs to `-060`, not here.
 *   - **That the type route answers 200.** Membership of the set the route
 *     declares as its domain, nothing more.
 *
 * WHY IT IMPORTS THE CONFIG RATHER THAN PARSING IT
 * ------------------------------------------------
 * Parse when the literal is COMPLETE, import when it is AGGREGATED. The
 * sidecars are literals, but the PAGES are not: each one places the shell and
 * the shared blocks by template reference, and a template's stamps (the page
 * header's, today) reach a page only through that reference. A per-file text
 * scan would count a template's stamps once instead of once per page that
 * draws them, and would have to re-implement the template expansion to know
 * which pages those are. Importing the app and expanding its references with
 * the engine's own pass dissolves it: the evaluated tree is the tree the
 * renderer serves.
 *
 * `src/admin/app.ts` imports cleanly under Bun: its only outside reference is
 * a type-only `sovrium` import, which is exactly the property `Admin Config
 * Only` gates next door. That check is what keeps this one importable.
 *
 * THE WHOLE APP, NOT THE DESIGN-SYSTEM BARREL
 * -------------------------------------------
 * It walks every page of the admin config rather than only the ones that stamp,
 * because the marker is not a design-system privilege: a stamp grown on a Data
 * or Operations page would be just as wrong and just as invisible. Every stamp
 * in the console is emitted from the design-system tree, and this keeps that
 * true.
 *
 * IT WALKS THE PAGES WITH THEIR TEMPLATE REFERENCES EXPANDED
 * ----------------------------------------------------------
 * The console's shell and its shared blocks are `console-*` templates in the
 * app's root `components`, which each page places by reference. A walk over
 * the raw `pages` reads `{ component: 'console-shell' }` and stops there: the
 * shell's stamps, and every stamp a shared block carries, sit in the template.
 * The walk goes through the engine's own `expandMatchedPageReferences` — the
 * same expansion the renderer runs before any page pass — so it reads the tree
 * the operator is served, and a stamp is counted once per page that draws it.
 * A reference the engine leaves unexpanded (an unknown name, a recursion)
 * stays a leaf here too.
 */

import adminApp from '@/admin/app'
import {
  CATALOG_COMPONENT_CATEGORIES,
  catalogedTypesOf,
} from '@/domain/models/app/pages/components/component-types/catalog'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { expandMatchedPageReferences } from '@/presentation/render/resolve/component-reference-expansion'
import { runCanaries } from '../lib/drift/canaries'
import { assertFloor } from '../lib/drift/floors'
import { scopeNote } from '../lib/tool-output'
import type { Canary } from '../lib/drift/canaries'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Floors
// =============================================================================

/**
 * ANTI-VACUITY, every one of them, and none is a size ratchet.
 *
 * This detector's failure mode is silence. It reports findings over the set of
 * stamps it FOUND, so a walker that stopped recognising `data-design-kit-type`
 * scores a perfect green while proving nothing at all. Each floor below sits on
 * a population that grows as the console grows, with clearance under today's
 * reading, so ordinary churn cannot reach it and a blinded parser cannot clear
 * it.
 *
 * The FINDING count is reported and never floored. Its healthy value is zero,
 * which is also its blinded value, so flooring it would assert nothing.
 *
 * If you change these, MEASURE first.
 */

/** Object nodes the recursive walk must reach, over the EXPANDED pages. */
const MIN_WALKED_NODES = 9500

/**
 * `data-design-kit-type` occurrences.
 *
 * Sized so that losing one large page of stamps fails here, while the diffuse
 * case, several small pages going dark, is `MIN_STAMPED_PAGES`'s to catch.
 *
 * Markers GROW as the console grows, so this floor is expected to be re-measured
 * upward.
 */
const MIN_STAMP_MARKERS = 64

/**
 * Admin pages carrying at least one stamp.
 *
 * This is the "the console documents itself with the kit" property, floored
 * rather than asserted page-by-page: which pages carry the marker is a design
 * decision, while losing several of them at once is unambiguously drift.
 */
const MIN_STAMPED_PAGES = 5

/** Catalogued component types. */
const MIN_CATALOGUED_TYPES = 60

// =============================================================================
// Detector
// =============================================================================

/** What one page's component tree stamps. */
interface PageAudit {
  /** Distinct types the page stamps on a real element. */
  readonly stamped: readonly string[]
  /** Marker occurrences, for the floors — NOT distinct. */
  readonly stampMarkers: number
  /** Object nodes reached, for the walk floor. */
  readonly nodes: number
}

const STAMP_ATTRIBUTE = 'data-design-kit-type'

/** A config node, as far as this walk needs to know. */
type ConfigNode = Readonly<Record<string, unknown>>

const propsOf = (node: ConfigNode): ConfigNode | undefined => {
  const { props } = node
  return props !== null && typeof props === 'object' ? (props as ConfigNode) : undefined
}

const stringAt = (bag: ConfigNode | undefined, key: string): string | undefined => {
  const value = bag?.[key]
  return typeof value === 'string' ? value : undefined
}

/** Walk one page declaration for every stamp it carries. */
export function auditPage(page: unknown): PageAudit {
  const stamped = new Set<string>()
  let stampMarkers = 0
  let nodes = 0

  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child)
      return
    }
    if (node === null || typeof node !== 'object') return
    nodes += 1
    const record = node as ConfigNode

    const stamp = stringAt(propsOf(record), STAMP_ATTRIBUTE)
    if (stamp !== undefined) {
      stamped.add(stamp)
      stampMarkers += 1
    }

    for (const value of Object.values(record)) visit(value)
  }

  visit(page)

  return {
    stamped: [...stamped].toSorted((a, b) => a.localeCompare(b)),
    stampMarkers,
    nodes,
  }
}

// =============================================================================
// Findings
// =============================================================================

export interface Finding {
  /** The page's `id`, or its path, or `<unnamed>` — whichever it has. */
  readonly page: string
  readonly detail: string
}

const REMEDY =
  'A stamp asserts "this element is an instance of this catalogued type", and the name is a ' +
  'plain string everywhere it is written — a `data-design-kit-type` prop in a page sidecar ' +
  'or a `console-*` template — so nothing else reports this. Either the type was renamed ' +
  '(follow the rename into the sidecar or template that writes it) or the name was never a type. ' +
  '`ADMIN-DESIGN-SYSTEM-118` locates `[data-design-kit-type="card"]` by name, so a rename that ' +
  'reaches `card` also reddens that spec — mounted, and only that one name.'

/** Name a page the way a reader would find it again. */
function pageLabelOf(page: unknown): string {
  if (page === null || typeof page !== 'object') return '<unnamed>'
  const record = page as ConfigNode
  return stringAt(record, 'id') ?? stringAt(record, 'path') ?? '<unnamed>'
}

export interface KitStampAuditResult {
  readonly findings: readonly Finding[]
  readonly pages: number
  readonly nodes: number
  readonly stampMarkers: number
  readonly stampedPages: number
  /** Distinct type names stamped anywhere in the app. */
  readonly distinctTypes: number
}

/**
 * The assertion, over a whole app's pages.
 *
 * `catalogued` is passed in rather than read here so the canaries can drive the
 * same detector against a fixed catalogue and stay green when the real one
 * moves.
 */
export function auditKitStamps(input: {
  readonly pages: readonly unknown[]
  readonly catalogued: ReadonlySet<string>
}): KitStampAuditResult {
  const findings: Finding[] = []
  const distinct = new Set<string>()
  let nodes = 0
  let stampMarkers = 0
  let stampedPages = 0

  for (const page of input.pages) {
    const audit = auditPage(page)
    const label = pageLabelOf(page)

    nodes += audit.nodes
    stampMarkers += audit.stampMarkers
    if (audit.stampMarkers > 0) stampedPages += 1
    for (const type of audit.stamped) distinct.add(type)

    // Every stamped name resolves to a catalogued component type.
    for (const type of audit.stamped) {
      if (!input.catalogued.has(type)) {
        findings.push({
          page: label,
          detail: `stamps \`${type}\`, which is not a catalogued component type`,
        })
      }
    }
  }

  return {
    findings,
    pages: input.pages.length,
    nodes,
    stampMarkers,
    stampedPages,
    distinctTypes: distinct.size,
  }
}

// =============================================================================
// Canaries — the detector proves it still measures, on inputs it ships
// =============================================================================

type KitStampCanary = Canary<unknown>

const stampNode = (type: string): unknown => ({
  type,
  props: { [STAMP_ATTRIBUTE]: type },
  children: [],
})

/** A page whose stamps sit four levels down, the way real ones do. */
const nestedPage = (stamps: readonly string[]): unknown => ({
  id: 'canary',
  components: [
    {
      type: 'container',
      children: [
        {
          type: 'container',
          children: [{ type: 'card', children: stamps.map(stampNode) }],
        },
      ],
    },
  ],
})

const CANARY_CATALOGUE: ReadonlySet<string> = new Set([
  'card',
  'container',
  'form',
  'link',
  'swatch',
  'text',
])

const CANARIES: readonly KitStampCanary[] = [
  // ── Must flag ─────────────────────────────────────────────────────────────
  {
    name: 'a stamped name outside the catalogue (the renamed-type case)',
    input: nestedPage(['comment-count']),
    expect: 'flag',
    why: 'The detector no longer flags a stamped name that is not in the catalogue, so a catalogue rename would leave the console documenting a type that does not exist.',
  },
  {
    name: 'an uncatalogued stamp reached only through a `.map()`-shaped array of arrays',
    input: {
      id: 'canary',
      components: [[[{ props: { [STAMP_ATTRIBUTE]: 'comment-count' } }]]],
    },
    expect: 'flag',
    why: 'The walk no longer descends through nested arrays, which is the shape a list of stamped children arrives in.',
  },
  {
    name: 'one bad name among good ones — the partial-rename case',
    input: nestedPage(['card', 'container', 'comment-count', 'text']),
    expect: 'flag',
    why: 'The detector stops at the first catalogued name instead of checking every stamp on the page.',
  },
  // ── Must NOT flag — each pins a rule this check deliberately does not have ─
  {
    name: 'a REFUSED-but-catalogued type — `form` is refused for DRAWING, not for documenting',
    input: nestedPage(['form']),
    expect: 'silent',
    why: 'The detector now flags a catalogued type whose exclusion is about preview frames rather than catalogue membership.',
  },
  {
    name: 'a page with no stamps at all — floored, not asserted per page',
    input: { id: 'canary', components: [{ type: 'card', children: [] }] },
    expect: 'silent',
    why: 'The detector now flags a page that carries no stamp, which is floored across the app rather than asserted page by page.',
  },
  {
    name: 'a page stamping a strict SUBSET of the catalogue — coverage is `-060`’s, not this check’s',
    input: nestedPage(['card', 'text']),
    expect: 'silent',
    why: 'The detector now demands catalogue coverage, which would flag every page — a dialog and a drawer cannot appear in a screen at rest.',
  },
  {
    name: 'a healthy page: several catalogued types, each stamped on a real element',
    input: nestedPage(['card', 'container', 'link', 'swatch', 'text']),
    expect: 'silent',
    why: 'The detector now flags a page satisfying the assertion, so every finding it reports is noise.',
  },
]

// =============================================================================
// Report
// =============================================================================

function formatReport(findings: readonly Finding[]): string {
  return [
    `Kit Stamp Drift: ${findings.length} finding(s).`,
    '',
    `  uncatalogued (${findings.length}):`,
    ...findings.map((finding) => `    ${finding.page} — ${finding.detail}`),
    `    → ${REMEDY}`,
    '',
    '  Re-run: bun run scripts/drift/check-kit-stamp-drift.ts',
  ].join('\n')
}

// =============================================================================
// Entry point
// =============================================================================

type ExpandablePage = Parameters<typeof expandMatchedPageReferences>[0] extends
  { readonly page: infer P } | undefined
  ? P
  : never

/** The admin pages as the renderer reads them: every template reference inlined. */
export function expandedAdminPages(): readonly unknown[] {
  const app = adminApp as {
    readonly pages?: readonly ExpandablePage[]
    readonly components?: Parameters<typeof expandMatchedPageReferences>[1]
  }
  return (app.pages ?? []).map(
    (page) => expandMatchedPageReferences({ page }, app.components)?.page ?? page
  )
}

export function runKitStampDrift(): DriftOutcome {
  const catalogued = new Set(CATALOG_COMPONENT_CATEGORIES.flatMap((c) => catalogedTypesOf(c)))
  assertFloor({
    check: 'check-kit-stamp-drift',
    name: 'catalogued component type(s)',
    actual: catalogued.size,
    min: MIN_CATALOGUED_TYPES,
    why: 'An empty registry makes every stamped name a finding, and a partial one makes a live type read as a rename.',
  })

  runCanaries('check-kit-stamp-drift', CANARIES, (page) => {
    return auditKitStamps({ pages: [page], catalogued: CANARY_CATALOGUE }).findings.length > 0
  })

  const pages = expandedAdminPages()
  const result = auditKitStamps({ pages, catalogued })

  assertFloor({
    check: 'check-kit-stamp-drift',
    name: `node(s) walked across ${result.pages} admin page(s)`,
    actual: result.nodes,
    min: MIN_WALKED_NODES,
    why: 'A recursion that stopped descending reports every page as clean.',
  })
  assertFloor({
    check: 'check-kit-stamp-drift',
    name: `\`${STAMP_ATTRIBUTE}\` marker(s)`,
    actual: result.stampMarkers,
    min: MIN_STAMP_MARKERS,
    why: 'Findings are reported over the stamps FOUND, so a walker blind to this attribute scores a perfect green.',
  })
  assertFloor({
    check: 'check-kit-stamp-drift',
    name: `admin page(s) of ${result.pages} carrying a \`${STAMP_ATTRIBUTE}\` stamp`,
    actual: result.stampedPages,
    min: MIN_STAMPED_PAGES,
    why: 'Dropping the stamps from a template is the one way to satisfy the assertion above while retiring the claim entirely.',
  })

  scopeNote(
    'kit-stamp-drift',
    `  Kit Stamp Drift scope — ${result.pages} admin page(s), ${result.nodes} node(s), ` +
      `${result.stampedPages} page(s) carrying a stamp, ${result.stampMarkers} ` +
      `\`${STAMP_ATTRIBUTE}\` marker(s) naming ${result.distinctTypes} distinct type(s), against ` +
      `${catalogued.size} catalogued type(s) across ${CATALOG_COMPONENT_CATEGORIES.length} ` +
      `published categor(ies). One assertion: every stamped name is a catalogued component ` +
      `type, which nothing else reports — a stamp is a plain string prop to tsc and eslint. ` +
      `Pages are walked with their template references expanded. ${result.findings.length} finding(s), ` +
      `which must be 0. Emptiness guarantee: four floors (${MIN_CATALOGUED_TYPES} catalogued ` +
      `types / ${MIN_WALKED_NODES} nodes / ${MIN_STAMP_MARKERS} stamp markers / ` +
      `${MIN_STAMPED_PAGES} stamped pages) and ${CANARIES.length} synthetic pages this check ` +
      `ships, four of which must NOT flag — pinning that a refused-but-catalogued type, a page ` +
      `with no stamps, and a page stamping only part of the catalogue are all legal. The ` +
      `finding count is REPORTED and never floored: its healthy value is zero. ` +
      `Not covered: whether a stamped element actually RENDERS behind its \`visibility\` gate ` +
      `or empty \`dataSource\` (a runtime spec only); whether a given page ought to stamp ` +
      `(floored, not asserted); whether every catalogued type is stamped somewhere ` +
      `(a runtime spec owns kit coverage); whether the type route answers 200 (membership of its ` +
      `declared domain only).`
  )

  return {
    ok: result.findings.length === 0,
    report: result.findings.length === 0 ? '' : formatReport(result.findings),
  }
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

if (import.meta.main) {
  try {
    const outcome = runKitStampDrift()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log('✓ Kit Stamp Drift — every stamped kit type is a catalogued component type')
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-kit-stamp-drift failed: ${message}`)
    process.exit(2)
  }
}
